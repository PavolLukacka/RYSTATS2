using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddMemoryCache();
builder.Services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;   // nothing secret is ever sent, so this is safe
    o.MimeTypes = [.. ResponseCompressionDefaults.MimeTypes, "image/svg+xml"];
});
builder.Services.AddSingleton<Ryanair>();
builder.Services.AddHttpClient(Ryanair.HttpName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; SocialStrats/2.0)");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
});

// Each visitor gets their own allowance, so one busy visitor cannot lock out the rest.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("api", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 240, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    app.UseHttpsRedirection();
}
app.UseResponseCompression();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRateLimiter();

app.MapGet("/privacy", () => Results.Redirect("/privacy.html"));

var api = app.MapGroup("/api").RequireRateLimiting("api").AddEndpointFilter(async (ctx, next) =>
{
    try
    {
        return await next(ctx);
    }
    catch (BadInput e)
    {
        return Results.BadRequest(new { error = e.Message });
    }
    catch (Refused e)
    {
        app.Logger.LogWarning("{Message}", e.Message);
        return Results.Json(new { error = e.Message }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
    catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException
                              || (e is TaskCanceledException && !ctx.HttpContext.RequestAborted.IsCancellationRequested))
    {
        app.Logger.LogWarning(e, "Ryanair request failed");
        return Results.Json(new { error = "Ryanair did not answer." }, statusCode: StatusCodes.Status502BadGateway);
    }
});

api.MapGet("/airports", async (string? lang, Ryanair ryanair, CancellationToken ct) =>
    (await ryanair.AirportsAsync(lang, ct)).Values.OrderBy(a => a.Name));

api.MapGet("/fares", async ([AsParameters] Search search, Ryanair ryanair, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    var perOrigin = await Task.WhenAll(origins.Select(o => ryanair.FaresAsync(o, query, search.Lang, ct)));
    return Results.Ok(perOrigin.SelectMany(f => f).OrderBy(f => f.Price));
});

api.MapGet("/mixed", async ([AsParameters] Search search, string to, Ryanair ryanair, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    Ryanair.WorkQuietly();
    return new { trip = await ryanair.MixedAsync(origins, Input.Iata(to), query, search.Lang, ct) };
});

api.MapGet("/combinations", async ([AsParameters] Search search, string to, Ryanair ryanair, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    return await ryanair.CombinationsAsync(origins, Input.Iata(to), query, search.Lang, ct);
});

api.MapGet("/calendar", async (string from, string to, string month, string? takeOff, string? land, string? currency, Ryanair ryanair, CancellationToken ct) =>
    await ryanair.CalendarAsync(Input.Iata(from), Input.Iata(to), Input.Date(month + "-01"), Input.Currency(currency),
        new LegTimes(Input.Span(takeOff), Input.Span(land)), ct));

api.MapGet("/flights", async (string from, string to, string date, string? currency, Ryanair ryanair, CancellationToken ct) =>
    await ryanair.FlightsAsync(Input.Iata(from), Input.Iata(to), Input.Date(date), Input.Currency(currency), ct));

// Have the airport list ready before the first visitor asks for it.
app.Lifetime.ApplicationStarted.Register(() => _ = Task.Run(async () =>
{
    try { await app.Services.GetRequiredService<Ryanair>().AirportsAsync("en", CancellationToken.None); }
    catch (Exception e) { app.Logger.LogWarning("The airport list is not ready yet: {Message}", e.Message); }
}));

app.Run();

class BadInput(string message) : Exception(message);

/// <summary>The search as it arrives in the address.</summary>
record Search(string From, string Start, string End, string? Trip, int? NightsMin, int? NightsMax, string? OutDays, string? BackDays, string? BackBy,
    string? OutTakeOff, string? OutLand, string? BackTakeOff, string? BackLand, string? Currency, string? Lang)
{
    public (string[] Origins, FareQuery Query) Read()
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var first = Input.Date(Start);
        if (first < today) first = today;
        var last = Input.Date(End);
        if (last < first || last > first.AddDays(370)) throw new BadInput("Pick an end date within a year after the start date.");

        var origins = From.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(Input.Iata).Distinct().ToArray();
        if (origins.Length is 0 or > 4) throw new BadInput("Pick 1 to 4 departure airports.");

        var min = Math.Clamp(NightsMin ?? 2, 1, 30);
        var most = Math.Clamp(NightsMax ?? 5, min, 30);
        var home = string.IsNullOrEmpty(BackBy) ? last.AddDays(most) : Input.Date(BackBy);
        if (home < first) throw new BadInput("The return has to be after the departure.");
        return (origins, new FareQuery(first, last, home, Trip == "return", min, most, Input.Days(OutDays), Input.Days(BackDays), Input.Currency(Currency),
            new LegTimes(Input.Span(OutTakeOff), Input.Span(OutLand)), new LegTimes(Input.Span(BackTakeOff), Input.Span(BackLand))));
    }
}

static class Input
{
    static readonly string[] Currencies = ["EUR", "GBP", "USD", "CZK", "PLN", "HUF", "CHF", "SEK"];

    public static string Iata(string value)
    {
        value = value.Trim().ToUpperInvariant();
        return value.Length == 3 && value.All(char.IsAsciiLetter) ? value : throw new BadInput("Airport codes have three letters.");
    }

    public static DateOnly Date(string value) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d : throw new BadInput("Dates look like 2027-02-28.");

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
