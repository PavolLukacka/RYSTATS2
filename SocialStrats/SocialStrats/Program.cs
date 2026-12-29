using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddMemoryCache(o => o.SizeLimit = Shared.Room);
// The page may live at another address than this server (see render.yaml).
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins((builder.Configuration["PAGE_ORIGINS"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)).SetPreflightMaxAge(TimeSpan.FromDays(1))));
builder.Services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;   // nothing secret is ever sent, so this is safe
    o.MimeTypes = [.. ResponseCompressionDefaults.MimeTypes, "image/svg+xml"];
});
builder.Services.AddSingleton<Ryanair>();
builder.Services.AddSingleton<Wizz>();
builder.Services.AddSingleton<Planner>();
builder.Services.AddHttpClient(Courier.HttpName, client =>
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
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1) }));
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
app.UseResponseCompression();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseCors();
app.UseRateLimiter();

app.MapGet("/api/awake", (HttpContext ctx) => { ctx.Response.Headers.CacheControl = "no-store"; return "yes"; });
app.MapGet("/privacy", () => Results.Redirect("/privacy.html"));

var api = app.MapGroup("/api").RequireRateLimiting("api").AddEndpointFilter(async (ctx, next) =>
{
    try
    {
        var answer = await next(ctx);
        ctx.HttpContext.Response.Headers.CacheControl = "public, max-age=300";   // the same search again need not come here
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
    (await planner.AirportsAsync(lang, ct)).Values.OrderBy(a => a.Name));

// Ryanair answers for all places at once.
api.MapGet("/fares", async ([AsParameters] Search search, Ryanair ryanair, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    if (!query.Airlines.Contains("FR")) return Results.Ok(Array.Empty<Fare>());
    var perOrigin = await Task.WhenAll(origins.Select(o => ryanair.FaresAsync(o, query, search.Lang, ct)));
    return Results.Ok(perOrigin.SelectMany(f => f).OrderBy(f => f.Price));
});

// Wizz Air has to be asked place by place, so the page gets a quick first answer and then the prices a few places at a time.
api.MapGet("/wizz/places", async ([AsParameters] Search search, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    return await planner.WizzStartAsync(origins[0], query, search.Lang, ct);
});
api.MapGet("/wizz/fares", async ([AsParameters] Search search, string to, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    var places = to.Split(',').Select(Input.Iata).Distinct().ToArray();
    Courier.WorkQuietly();
    if (places.Length > 10) throw new BadInput("Ask for at most 10 places at once.");
    return await planner.WizzFaresAsync(origins[0], places, query, search.Lang, ct);
});

// Slower than the plain searches, so the page asks for it afterwards.
api.MapGet("/mixed", async ([AsParameters] Search search, string to, string? home, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    Courier.WorkQuietly();
    return new { trip = await planner.MixedAsync(origins, Input.Iata(to), home == "same", query, search.Lang, ct) };
});

api.MapGet("/combinations", async ([AsParameters] Search search, string to, Planner planner, CancellationToken ct) =>
{
    var (origins, query) = search.Read();
    return await planner.CombinationsAsync(origins, Input.Iata(to), query, search.Lang, ct);
});

// back is true for the way home. Wizz Air then uses the currency of the airport where the trip began.
api.MapGet("/calendar", async (string from, string to, string month, bool? back, string? takeOff, string? land, string? currency, string? airlines, Planner planner, CancellationToken ct) =>
    await planner.CalendarAsync(Input.Iata(from), Input.Iata(to), back ?? false, Input.Date(month + "-01"), Input.Currency(currency),
        new LegTimes(Input.Span(takeOff), Input.Span(land)), Input.Airlines(airlines), ct));

api.MapGet("/flights", async (string from, string to, string date, bool? back, string? currency, string? airlines, Planner planner, CancellationToken ct) =>
    await planner.FlightsAsync(Input.Iata(from), Input.Iata(to), back ?? false, Input.Date(date), Input.Currency(currency), Input.Airlines(airlines), ct));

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
    string? OutTakeOff, string? OutLand, string? BackTakeOff, string? BackLand, string? Currency, string? Lang, string? Airlines)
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
