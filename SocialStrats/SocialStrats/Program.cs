using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;

var builder = WebApplication.CreateBuilder(args);

// Every honest request is tiny, so big or slow ones are turned away early.
builder.WebHost.ConfigureKestrel(o =>
{
    o.AddServerHeader = false;
    o.Limits.MaxRequestBodySize = 16 * 1024;
    o.Limits.MaxRequestLineSize = 4 * 1024;
    o.Limits.MaxRequestHeadersTotalSize = 16 * 1024;
    o.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(10);
    o.Limits.MaxConcurrentConnections = 2000;
});

builder.Services.AddMemoryCache(o => o.SizeLimit = Shared.Room);
// The page may live at another address than this server (see render.yaml).
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins((builder.Configuration["PAGE_ORIGINS"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)).WithHeaders("Authorization", "Content-Type").WithMethods("GET", "POST").SetPreflightMaxAge(TimeSpan.FromDays(1))));
builder.Services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;   // nothing secret is ever sent, so this is safe
    o.MimeTypes = [.. ResponseCompressionDefaults.MimeTypes, "image/svg+xml"];
});
builder.Services.AddSingleton<Ryanair>();
builder.Services.AddSingleton<Wizz>();
builder.Services.AddSingleton<Planner>();
builder.Services.AddSingleton<Members>();
builder.Services.AddSingleton<Premium>();
builder.Services.AddHttpClient("stripe", client => client.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddHttpClient(Courier.HttpName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; SocialStrats/2.0)");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
});

// Each visitor gets their own allowance, so one busy visitor cannot lock out the rest. Guests get enough for several
// full searches in ten minutes; people who signed in are counted by account, so sharing a network does not hurt them.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("api", ctx =>
    {
        var connection = Members.Connection(ctx.Connection.RemoteIpAddress);
        return ctx.Items["member"] is string person ? Window("member " + person, 400, 1)
            : ctx.RequestServices.GetRequiredService<Members>().Required ? Window("guest " + connection, 80, 10)
            : Window(connection, 600, 1);
    });
    options.AddPolicy("sign-in", ctx => Window("sign-in " + Members.Connection(ctx.Connection.RemoteIpAddress), 10, 1));

    static RateLimitPartition<string> Window(string who, int most, int minutes) => RateLimitPartition.GetFixedWindowLimiter(who,
        _ => new FixedWindowRateLimiterOptions { PermitLimit = most, Window = TimeSpan.FromMinutes(minutes) });
});

var app = builder.Build();

// On Render every request comes through Cloudflare and Render's own proxy, which pass on who asked and how.
if (app.Configuration.GetValue<bool>("BEHIND_PROXY"))
{
    app.Use((ctx, next) =>
    {
        var visitor = ctx.Request.Headers["CF-Connecting-IP"].FirstOrDefault() ?? ctx.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0];
        if (System.Net.IPAddress.TryParse(visitor?.Trim(), out var ip)) ctx.Connection.RemoteIpAddress = ip;
        if (ctx.Request.Headers["X-Forwarded-Proto"].FirstOrDefault()?.StartsWith("https") == true) ctx.Request.Scheme = "https";
        return next(ctx);
    });
}

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    app.UseHttpsRedirection();
}
app.Use((ctx, next) =>
{
    var h = ctx.Response.Headers;
    h.XContentTypeOptions = "nosniff";
    h.XFrameOptions = "DENY";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(self), payment=()";
    if (ctx.Request.Path.StartsWithSegments("/api")) h.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
    return next(ctx);
});
app.UseResponseCompression();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseCors();
app.Use(async (ctx, next) =>
{
    ctx.Items["member"] = await ctx.RequestServices.GetRequiredService<Members>().WhoAsync(ctx.Request);
    await next(ctx);
});
app.UseRateLimiter();

app.MapGet("/api/awake", (HttpContext ctx) => { ctx.Response.Headers.CacheControl = "no-store"; return "yes"; });
app.MapPost("/api/session", async (Proof proof, Members members, HttpContext ctx, CancellationToken ct) =>
{
    ctx.Response.Headers.CacheControl = "no-store";
    if (proof.Code is { Length: > 0 } code) return members.ReviewIn(code) is { } review ? Results.Ok(review) : Results.Unauthorized();
    try { return await members.SignInAsync(proof.Credential, ct) is { } pass ? Results.Ok(pass) : Results.Unauthorized(); }
    catch (HttpRequestException) { return Results.StatusCode(StatusCodes.Status502BadGateway); }
}).RequireRateLimiting("sign-in");
// Premium. The money part goes to Stripe; what we answer is personal and never kept by a browser.
var pay = app.MapGroup("/api/premium").AddEndpointFilter(async (ctx, next) =>
{
    ctx.HttpContext.Response.Headers.CacheControl = "no-store";
    try { return await next(ctx); }
    catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException || (e is TaskCanceledException && !ctx.HttpContext.RequestAborted.IsCancellationRequested))
    {
        app.Logger.LogWarning("Stripe did not answer: {Message}", e.Message);
        return Results.StatusCode(StatusCodes.Status502BadGateway);
    }
});
pay.MapGet("", async (Premium premium, HttpContext ctx, CancellationToken ct) =>
{
    var paid = await premium.StateAsync(ctx.Items["member"] as string, ct);
    return new { offered = premium.Offered, active = paid.Active, until = paid.Active ? paid.Until?.ToUnixTimeMilliseconds() : null, ending = paid.Active && paid.Ending, gift = paid.Gift, price = await premium.PriceAsync(ct) };
}).RequireRateLimiting("api");
pay.MapPost("/checkout", async (string? lang, Premium premium, HttpContext ctx, CancellationToken ct) => !premium.Offered ? Results.NotFound() : ctx.Items["member"] is not string member ? Results.Unauthorized()
    : Results.Ok(new { url = await premium.CheckoutAsync(member, ctx.Request.Headers.Origin, Input.Lang(lang), ct) })).RequireRateLimiting("sign-in");
pay.MapPost("/portal", async (string? lang, Premium premium, HttpContext ctx, CancellationToken ct) => !premium.Offered ? Results.NotFound() : ctx.Items["member"] is not string member ? Results.Unauthorized()
    : await premium.PortalAsync(member, ctx.Request.Headers.Origin, Input.Lang(lang), ct) is { } url ? Results.Ok(new { url }) : Results.NotFound()).RequireRateLimiting("sign-in");
pay.MapPost("/confirm", async (Bought bought, Premium premium, HttpContext ctx, CancellationToken ct) => !premium.Offered ? Results.NotFound() : ctx.Items["member"] is not string member ? Results.Unauthorized()
    : Results.Ok(new { active = await premium.ConfirmAsync(member, bought.Session, ct) })).RequireRateLimiting("sign-in");
app.MapGet("/privacy", () => Results.Redirect("/privacy.html"));
app.MapGet("/terms", () => Results.Redirect("/terms.html"));

var api = app.MapGroup("/api").RequireRateLimiting("api").AddEndpointFilter(async (ctx, next) =>
{
    try
    {
        var answer = await next(ctx);
        // The same search again need not come here, but a refusal may be over a moment later, after signing in or paying.
        ctx.HttpContext.Response.Headers.CacheControl = answer is IStatusCodeHttpResult { StatusCode: >= 400 } ? "no-store" : "private, max-age=300";
        return answer;
    }
    catch (BadInput e)
    {
        return Results.BadRequest(new { error = e.Message });
    }
    catch (Exception e) when (e is Refused or Busy)
    {
        app.Logger.LogWarning("{Message}", e.Message);
        return Results.Json(new { error = e.Message }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
    catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException
                              || (e is TaskCanceledException && !ctx.HttpContext.RequestAborted.IsCancellationRequested))
    {
        app.Logger.LogWarning(e, "An airline request failed");
        return Results.Json(new { error = "The airline did not answer." }, statusCode: StatusCodes.Status502BadGateway);
    }
});

api.MapGet("/airports", async (string? lang, Planner planner, CancellationToken ct) =>
    (await planner.AirportsAsync(Input.Lang(lang), ct)).Values.OrderBy(a => a.Name));

// Everything a guest cannot use goes through this.
var full = api.MapGroup("").AddEndpointFilter(async (ctx, next) => MayUseAll(ctx.HttpContext) ? await next(ctx) : Results.Unauthorized());
static bool MayUseAll(HttpContext ctx) => ctx.Items["member"] is string || !ctx.RequestServices.GetRequiredService<Members>().Required;

// Ryanair answers for all places at once.
api.MapGet("/fares", async ([AsParameters] Search search, Ryanair ryanair, Planner planner, HttpContext ctx, CancellationToken ct) =>
{
    if (search.HasTimes && !MayUseAll(ctx)) return Results.Unauthorized();
    var (origins, query) = search.Read();
    await planner.CheckAsync(origins, ct);
    if (!query.Airlines.Contains("FR")) return Results.Ok(Array.Empty<Fare>());
    var perOrigin = await Task.WhenAll(origins.Select(o => ryanair.FaresAsync(o, query, search.Lang, ct)));
    return Results.Ok(perOrigin.SelectMany(f => f).OrderBy(f => f.Price));
});

// Wizz Air has to be asked place by place, so the page gets a quick first answer and then the prices a few places at a time.
api.MapGet("/wizz/places", async ([AsParameters] Search search, Planner planner, HttpContext ctx, CancellationToken ct) =>
{
    if (search.HasTimes && !MayUseAll(ctx)) return Results.Unauthorized();
    var (origins, query) = search.Read();
    await planner.CheckAsync(origins, ct);
    return Results.Ok(await planner.WizzStartAsync(origins[0], query, search.Lang, ct));
});
api.MapGet("/wizz/fares", async ([AsParameters] Search search, string to, Planner planner, HttpContext ctx, CancellationToken ct) =>
{
    if (search.HasTimes && !MayUseAll(ctx)) return Results.Unauthorized();
    var (origins, query) = search.Read();
    var places = to.Split(',').Select(Input.Iata).Distinct().ToArray();
    Courier.WorkQuietly();
    if (places.Length > 10) throw new BadInput("Ask for at most 10 places at once.");
    await planner.CheckAsync([.. origins, .. places], ct);
    return Results.Ok(await planner.WizzFaresAsync(origins[0], places, query, search.Lang, ct));
});

// Slower than the plain searches, so the page asks for it afterwards.
full.MapGet("/mixed", async ([AsParameters] Search search, string to, string? home, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    Courier.WorkQuietly();
    await planner.CheckAsync([.. origins, Input.Iata(to)], ct);
    return new { trip = await planner.MixedAsync(origins, Input.Iata(to), home == "same", query, search.Lang, ct) };
});

full.MapGet("/combinations", async ([AsParameters] Search search, string to, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    await planner.CheckAsync([.. origins, Input.Iata(to)], ct);
    return await planner.CombinationsAsync(origins, Input.Iata(to), query, search.Lang, ct);
});

// back is true for the way home. Wizz Air then uses the currency of the airport where the trip began.
full.MapGet("/calendar", async (string from, string to, string month, bool? back, string? after, string? takeOff, string? land, string? currency, string? airlines, Planner planner, CancellationToken ct) =>
{
    await planner.CheckAsync([Input.Iata(from), Input.Iata(to)], ct);
    var isBack = back ?? false;
    return await planner.CalendarAsync(Input.Iata(from), Input.Iata(to), isBack, Input.Soon(month + "-01"), Input.Currency(currency),
        new LegTimes(Input.Span(takeOff), Input.Span(land)), Input.Airlines(airlines), isBack && !string.IsNullOrEmpty(after) ? Input.DateTimeMinute(after) : null, ct);
});

full.MapGet("/flights", async (string from, string to, string date, bool? back, string? currency, string? airlines, Planner planner, CancellationToken ct) =>
{
    await planner.CheckAsync([Input.Iata(from), Input.Iata(to)], ct);
    return await planner.FlightsAsync(Input.Iata(from), Input.Iata(to), back ?? false, Input.Soon(date), Input.Currency(currency), Input.Airlines(airlines), ct);
});

// Only for people with Premium. These take many airline requests each, so they also wait behind ordinary searches.
var extra = api.MapGroup("/premium").AddEndpointFilter(async (ctx, next) =>
{
    var premium = ctx.HttpContext.RequestServices.GetRequiredService<Premium>();
    if (await premium.HasAsync(ctx.HttpContext.Items["member"] as string, ctx.HttpContext.RequestAborted)) return await next(ctx);
    return ctx.HttpContext.Items["member"] == null ? Results.Unauthorized() : Results.StatusCode(StatusCodes.Status402PaymentRequired);
});
extra.MapGet("/meet", async ([AsParameters] Search search, string friend, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    var friends = friend.Split(',').Select(Input.Iata).Where(f => f != origins[0]).Distinct().ToArray();
    if (query.End > query.Start.AddDays(31)) throw new BadInput("Pick one month.");
    if (friends.Length is 0 or > 3) throw new BadInput("Pick 1 to 3 other airports.");
    Courier.WorkQuietly();
    string[] homes = [origins[0], .. friends];
    await planner.CheckAsync(homes, ct);
    return await planner.MeetAsync(homes, query, search.Lang, ct);
});
extra.MapGet("/tours", async ([AsParameters] Search search, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    if (query.End > query.Start.AddDays(31)) throw new BadInput("Pick one month.");
    if (query.NightsMax > 10) throw new BadInput("Pick at most 10 nights in each city.");
    Courier.WorkQuietly();
    await planner.CheckAsync([origins[0]], ct);
    return await planner.ToursAsync(origins[0], query, search.Lang, ct);
});
extra.MapGet("/stays", async ([AsParameters] Search search, string to, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    if (query.End > query.Start.AddDays(31)) throw new BadInput("Pick one month.");
    Courier.WorkQuietly();
    await planner.CheckAsync([origins[0], Input.Iata(to)], ct);
    return await planner.StaysAsync(origins[0], Input.Iata(to), query, search.Lang, ct);
});
extra.MapGet("/year", async ([AsParameters] Search search, string to, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    if (query.End > query.Start.AddDays(31)) throw new BadInput("Ask month by month.");
    Courier.WorkQuietly();
    await planner.CheckAsync([origins[0], Input.Iata(to)], ct);
    return new { trip = await planner.CheapestAsync(origins[0], Input.Iata(to), query, search.Lang, ct) };
});

// Have the airport names ready before the first visitor asks for it.
app.Lifetime.ApplicationStarted.Register(() => _ = Task.Run(async () =>
{
    try { foreach (var lang in new[] { "en", "sk", "de" }) await app.Services.GetRequiredService<Planner>().AirportsAsync(lang, CancellationToken.None); }
    catch (Exception e) { app.Logger.LogWarning("The airport list is not ready yet: {Message}", e.Message); }
}));

app.Run();

class BadInput(string message) : Exception(message);

/// <summary>The search as it arrives in the address.</summary>
record Search(string From, string Start, string End, string? Trip, int? NightsMin, int? NightsMax, string? OutDays, string? BackDays, string? BackBy,
    string? OutTakeOff, string? OutLand, string? BackTakeOff, string? BackLand, string? Currency, [property: Microsoft.AspNetCore.Mvc.FromQuery(Name = "lang")] string? Language, string? Airlines)
{
    public bool HasTimes => $"{OutTakeOff}{OutLand}{BackTakeOff}{BackLand}" != "";

    /// <summary>Only the languages we have, so made-up ones cannot fill the memory.</summary>
    public string Lang => Input.Lang(Language);

    public (string[] Origins, FareQuery Query) Read()
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var first = Input.Date(Start);
        if (first < today) first = today;
        if (first > today.AddDays(500)) throw new BadInput("That is too far ahead.");
        var last = Input.Date(End);
        if (last < first || last > first.AddDays(370)) throw new BadInput("Pick an end date within a year after the start date.");

        var origins = From.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(Input.Iata).Distinct().ToArray();
        if (origins.Length is 0 or > 4) throw new BadInput("Pick 1 to 4 departure airports.");

        var min = Math.Clamp(NightsMin ?? 2, 1, 30);
        var most = Math.Clamp(NightsMax ?? 5, min, 30);
        var home = string.IsNullOrEmpty(BackBy) ? last.AddDays(most) : Input.Date(BackBy);
        if (home > last.AddDays(400)) throw new BadInput("That is too far ahead.");
        if (home < first) throw new BadInput("The return has to be after the departure.");
        return (origins, new FareQuery(first, last, home, Trip == "return", min, most, Input.Days(OutDays), Input.Days(BackDays), Input.Currency(Currency),
            new LegTimes(Input.Span(OutTakeOff), Input.Span(OutLand)), new LegTimes(Input.Span(BackTakeOff), Input.Span(BackLand)), Input.Airlines(Airlines)));
    }
}

static class Input
{
    static readonly string[] Currencies = ["EUR", "GBP", "USD", "CZK", "PLN", "HUF", "CHF", "SEK"];

    /// <summary>FR is Ryanair and W6 is Wizz Air. Nothing given means both.</summary>
    public static string Airlines(string? s) => s switch { null or "" or "FR,W6" => "FR,W6", "FR" or "W6" => s, _ => throw new BadInput("Unknown airline.") };
    public static string Iata(string value)
    {
        value = value.Trim().ToUpperInvariant();
        return value.Length == 3 && value.All(char.IsAsciiLetter) ? value : throw new BadInput("Airport codes have three letters.");
    }

    public static DateOnly Date(string value) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d : throw new BadInput("Dates look like 2027-02-28.");

    /// <summary>A date that airlines could sell now.</summary>
    public static DateOnly Soon(string value)
    {
        var d = Date(value);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        return d >= today.AddDays(-32) && d <= today.AddDays(500) ? d : throw new BadInput("Pick a date within the next year.");
    }

    /// <summary>A local arrival time such as "2027-02-11T10:00", normalized to minute precision.</summary>
    public static string DateTimeMinute(string value)
    {
        var clean = value.Trim();
        if (clean.Length == 19) clean = clean[..16];
        if (!DateTime.TryParseExact(clean, "yyyy-MM-dd'T'HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt))
            throw new BadInput("Times look like 2027-02-11T10:00.");
        Soon(DateOnly.FromDateTime(dt).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        return dt.ToString("yyyy-MM-dd'T'HH:mm:00", CultureInfo.InvariantCulture);
    }

    public static string Lang(string? value) => value is "sk" or "de" ? value : "en";

    public static string Currency(string? value) =>
        Currencies.FirstOrDefault(c => c.Equals(value, StringComparison.OrdinalIgnoreCase)) ?? "EUR";

    /// <summary>Reads a span such as "0600-1200". Empty means any time.</summary>
    public static Span Span(string? value)
    {
        if (string.IsNullOrEmpty(value)) return global::Span.Any;
        var parts = value.Split('-');
        if (parts.Length == 2 && Minute(parts[0]) is { } a && Minute(parts[1]) is { } b && a < b) return new Span(a, b);
        throw new BadInput("Times look like 0600-1200.");

        static int? Minute(string s) => s.Length == 4 && int.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out var n)
                                        && n / 100 <= 24 && n % 100 < 60 && n <= 2400 ? n / 100 * 60 + n % 100 : null;
    }

    public static string Days(string? value) => string.Join(',', (value ?? "")
        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(d => Enum.TryParse<DayOfWeek>(d, true, out var day) && Enum.IsDefined(day)
            ? day.ToString().ToUpperInvariant() : throw new BadInput("Days look like FRIDAY,SATURDAY."))
        .Distinct());
}
