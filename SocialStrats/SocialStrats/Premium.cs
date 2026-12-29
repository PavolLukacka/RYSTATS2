using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;

/// <summary>
/// Who has paid. Stripe takes the money on its own page and is the only record of it, so there is no list of customers here.
/// A subscription carries the member's code (see Members), and we ask Stripe for it. Off until STRIPE_KEY and STRIPE_PRICE are set.
/// </summary>
partial class Premium(IConfiguration settings, IHttpClientFactory http, IMemoryCache cache, Members members)
{
    readonly string key = settings["STRIPE_KEY"] ?? "", price = settings["STRIPE_PRICE"] ?? "";
    // Stripe can be the official seller: it then pays the VAT in every country and answers complaints, for a higher fee.
    readonly bool stripeSells = settings.GetValue<bool>("STRIPE_SELLS");
    readonly string stripe = settings["STRIPE_API"] ?? "https://api.stripe.com/v1/";
    readonly string[] pages = (settings["PAGE_ORIGINS"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries);

    /// <summary>Until is the end of the paid period. Ending says the subscription was cancelled and stops then.</summary>
    public record Paid(bool Active, string? Customer, DateTimeOffset? Until = null, bool Ending = false, bool Gift = false);
    public record Price(decimal Amount, string Currency, string Interval);

    /// <summary>People have to be signed in to buy, because the subscription belongs to their account.</summary>
    public bool Offered => key != "" && price != "" && pages.Length > 0 && members.Required;
    /// <summary>On someone's own computer there is nobody to pay, so everything is open.</summary>
    bool Own => pages.Length == 0 && !members.Required;

    public async Task<bool> HasAsync(string? member, CancellationToken ct) => (await StateAsync(member, ct)).Active;

    /// <summary>What the page shows about the visitor's subscription.</summary>
    public async Task<Paid> StateAsync(string? member, CancellationToken ct) 
    {
        if (Own) return new(true, null);
        if (!Offered || member == null) return new(false, null);
        if (!members.Gifted(member)) return await PaidAsync(member, ct);
        // Someone with free Premium may still have a subscription to look after. Stripe being down takes nothing from them.
        try { if (await PaidAsync(member, ct) is { Active: true } paid) return paid; }
        catch (Exception e) when (e is HttpRequestException or JsonException || (e is TaskCanceledException && !ct.IsCancellationRequested)) { }
        return new(true, null, Gift: true);
    }

    public async Task<Paid> PaidAsync(string member, CancellationToken ct) => (await cache.SharedAsync("premium:" + member, ct, async (entry, ct) =>
    {
        using var found = await AskAsync(HttpMethod.Get, $"subscriptions/search?limit=100&query={Uri.EscapeDataString($"metadata['member']:'{member}'")}", null, ct);
        var paid = found.RootElement.GetProperty("data").EnumerateArray().Where(s => MemberOf(s) == member).Select(Read).FirstOrDefault(p => p.Active) ?? new(false, null);
        entry.AbsoluteExpirationRelativeToNow = paid.Active ? TimeSpan.FromMinutes(10) : TimeSpan.FromMinutes(1);
        return paid;
    }))!;

    /// <summary>Stripe's search lags by up to a minute, so right after paying we look at the payment itself.</summary>
    public async Task<bool> ConfirmAsync(string member, string? session, CancellationToken ct)
    {
        if (session == null || !SessionId().IsMatch(session)) return false;
        JsonDocument found;
        try { found = await AskAsync(HttpMethod.Get, $"checkout/sessions/{session}?expand[]=subscription", null, ct); }
        catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.NotFound) { return false; }
        using (found)
        {
            var s = found.RootElement;
            // The payment has to be this person's, and the subscription must still be running: an old link proves nothing.
            if (Text(s, "client_reference_id") != member || !s.TryGetProperty("subscription", out var sub) || sub.ValueKind != JsonValueKind.Object || MemberOf(sub) != member || !Read(sub).Active) return false;
            cache.Set("premium:" + member, Read(sub), new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10) });
            return true;
        }
    }

    /// <summary>The address of Stripe's payment page, or of the page to manage a subscription that already runs.</summary>
    public async Task<string> CheckoutAsync(string member, string? origin, string lang, CancellationToken ct)
    {
        if ((await StateAsync(member, ct)) is { Active: true }) return await PortalAsync(member, origin, lang, ct) ?? Home(origin);
        var order = new Dictionary<string, string>
        {
            ["mode"] = "subscription", ["line_items[0][price]"] = price, ["line_items[0][quantity]"] = "1", ["locale"] = lang,
            ["client_reference_id"] = member, ["subscription_data[metadata][member]"] = member,
            ["success_url"] = Home(origin) + "?premium={CHECKOUT_SESSION_ID}", ["cancel_url"] = Home(origin),
        };
        if (stripeSells) order["managed_payments[enabled]"] = "true";
        using var made = await AskAsync(HttpMethod.Post, "checkout/sessions", order, ct);
        return Text(made.RootElement, "url")!;
    }

    public async Task<string?> PortalAsync(string member, string? origin, string lang, CancellationToken ct)
    {
        if ((await PaidAsync(member, ct)).Customer is not { } customer) return null;
        using var made = await AskAsync(HttpMethod.Post, "billing_portal/sessions", new() { ["customer"] = customer, ["return_url"] = Home(origin), ["locale"] = lang }, ct);
        return Text(made.RootElement, "url");
    }

    public async Task<Price?> PriceAsync(CancellationToken ct) => !Offered ? null : await cache.SharedAsync("premium-price", ct, async (entry, ct) =>
    {
        entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(1);
        using var found = await AskAsync(HttpMethod.Get, "prices/" + Uri.EscapeDataString(price), null, ct);
        var p = found.RootElement;
        return new Price(p.GetProperty("unit_amount").GetInt64() / 100m, Text(p, "currency")!.ToUpperInvariant(), Text(p.GetProperty("recurring"), "interval")!);
    });

    /// <summary>Only our own pages, so nobody can be sent elsewhere after paying.</summary>
    string Home(string? origin) => (pages.Contains(origin) ? origin : pages[0]) + "/";
    // While Stripe retries a card that failed, the subscription is past_due and people keep what they paid for.
    static Paid Read(JsonElement s) => new(Text(s, "status") is "active" or "trialing" or "past_due",
        s.GetProperty("customer") is { ValueKind: JsonValueKind.Object } c ? Text(c, "id") : Text(s, "customer"),
        Time(s, "cancel_at") ?? PeriodEnd(s), Time(s, "cancel_at") != null || (s.TryGetProperty("cancel_at_period_end", out var e) && e.ValueKind == JsonValueKind.True));
    /// <summary>Stripe keeps the paid period on the subscription's items.</summary>
    static DateTimeOffset? PeriodEnd(JsonElement s) => s.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Object && items.TryGetProperty("data", out var all) && all.ValueKind == JsonValueKind.Array
        ? all.EnumerateArray().Select(i => Time(i, "current_period_end")).Max() : null;
    static DateTimeOffset? Time(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? DateTimeOffset.FromUnixTimeSeconds(v.GetInt64()) : null;
    static string? MemberOf(JsonElement s) => s.TryGetProperty("metadata", out var m) && m.ValueKind == JsonValueKind.Object ? Text(m, "member") : null;
    static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    async Task<JsonDocument> AskAsync(HttpMethod how, string path, Dictionary<string, string>? form, CancellationToken ct)
    {
        using var ask = new HttpRequestMessage(how, stripe + path) { Content = form == null ? null : new FormUrlEncodedContent(form) };
        ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        ask.Headers.Add("Stripe-Version", "2026-12-16.endive");
        using var answer = await http.CreateClient("stripe").SendAsync(ask, ct);
        answer.EnsureSuccessStatusCode();                // the error holds the status only, never the key
        return await JsonDocument.ParseAsync(await answer.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
    }

    [GeneratedRegex("^cs_[A-Za-z0-9_]{8,200}$")]
    private static partial Regex SessionId();
}

record Bought(string? Session);
