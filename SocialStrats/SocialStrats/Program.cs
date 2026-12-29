using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddMemoryCache();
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
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    app.UseHttpsRedirection();
}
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
    catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException
                              || (e is TaskCanceledException && !ctx.HttpContext.RequestAborted.IsCancellationRequested))
    {
        app.Logger.LogWarning(e, "Ryanair request failed");
        return Results.Json(new { error = "Ryanair did not answer." }, statusCode: StatusCodes.Status502BadGateway);
    }
});

api.MapGet("/airports", async (string? lang, Ryanair ryanair, CancellationToken ct) =>
    (await ryanair.AirportsAsync(lang, ct)).Values.OrderBy(a => a.Name));

api.MapGet("/fares", async (string from, string start, string end, string? trip, int? nightsMin, int? nightsMax,
    string? outDays, string? backDays, string? currency, string? lang, Ryanair ryanair, CancellationToken ct) =>
{
    var today = DateOnly.FromDateTime(DateTime.UtcNow);
    var first = Input.Date(start);
    if (first < today) first = today;
    var last = Input.Date(end);
    if (last < first || last > first.AddDays(370)) throw new BadInput("Pick an end date within a year after the start date.");

    var origins = from.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(Input.Iata).Distinct().ToArray();
    if (origins.Length is 0 or > 4) throw new BadInput("Pick 1 to 4 departure airports.");

    var min = Math.Clamp(nightsMin ?? 2, 1, 30);
    var query = new FareQuery(first, last, trip == "return", min, Math.Clamp(nightsMax ?? 5, min, 30),
        Input.Days(outDays), Input.Days(backDays), Input.Currency(currency));

    var perOrigin = await Task.WhenAll(origins.Select(o => ryanair.FaresAsync(o, query, lang, ct)));
    return Results.Ok(perOrigin.SelectMany(f => f).OrderBy(f => f.Price));
});

api.MapGet("/calendar", async (string from, string to, string month, string? currency, Ryanair ryanair, CancellationToken ct) =>
    await ryanair.CalendarAsync(Input.Iata(from), Input.Iata(to), Input.Date(month + "-01"), Input.Currency(currency), ct));

app.Run();

class BadInput(string message) : Exception(message);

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

    public static string Days(string? value) => string.Join(',', (value ?? "")
        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(d => Enum.TryParse<DayOfWeek>(d, true, out var day) && Enum.IsDefined(day)
            ? day.ToString().ToUpperInvariant() : throw new BadInput("Days look like FRIDAY,SATURDAY."))
        .Distinct());
}
