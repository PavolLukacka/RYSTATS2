using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;

record WizzRoute(string To, decimal Least, string Currency, int MinutesOut, int MinutesBack);
record WizzFlight(string Departs, decimal Amount, string Currency, int Minutes);
record WizzTrip(string To, WizzFlight Out, WizzFlight? Back);
/// <summary>One day on a route. Wizz Air gives one price a day, so with several flights we cannot tell which one it is for.</summary>
record WizzDay(string Date, string[] Departs, decimal Amount, string Currency, bool Exact);

/// <summary>Reads the public price data behind wizzair.com. No key is needed.</summary>
partial class Wizz(IHttpClientFactory http, IMemoryCache cache)
{
    // Longer than for Ryanair, because all visitors together get only about 20 requests a minute.
    static readonly TimeSpan PriceLife = TimeSpan.FromHours(2);
    static readonly TimeSpan OldLife = TimeSpan.FromHours(4);   // shown at once meanwhile, see Shared
    const int Block = 42;   // the most days Wizz Air gives at once
    // Wizz Air answers 503 after roughly 150 requests in five minutes, so this stays under that.
    readonly Courier courier = new(http, "Wizz Air", burst: 40, perSecond: 0.35, rest: TimeSpan.FromMinutes(1), busyMeansStop: true);

    /// <summary>The address of the price data contains a version number that changes every few days. The home page names it.</summary>
    async Task<string> ApiAsync(CancellationToken ct) => (await cache.SharedAsync("wizz:api", OldLife, ct, async (entry, ct) =>
    {
        entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6);
        using var client = http.CreateClient(Courier.HttpName);
        using var page = new StreamReader(await client.GetStreamAsync("https://www.wizzair.com/en-gb", ct));
        var seen = new StringBuilder();
        var part = new char[64 * 1024];
        for (int n; (n = await page.ReadAsync(part, ct)) > 0;)
        {
            seen.Append(part, 0, n);
            var found = ApiAddress().Match(seen.ToString());
            if (found.Success) return $"https://{found.Value.TrimEnd('/')}/Api";
            if (seen.Length > 200) seen.Remove(0, seen.Length - 200);
        }
        throw new HttpRequestException("Wizz Air's price data was not found.");
    }))!;
    [GeneratedRegex(@"be\.wizzair\.com/\d+\.\d+\.\d+/")]
    private static partial Regex ApiAddress();

    async Task<JsonDocument> AskAsync(string path, CancellationToken ct, object? body = null)
    {
        try { return await courier.AskAsync($"{await ApiAsync(ct)}/{path}", ct, body); }
        catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.NotFound)
        {
            cache.Remove("wizz:api");   // a new version has just come out
            return await courier.AskAsync($"{await ApiAsync(ct)}/{path}", ct, body);
        }
    }

    public async Task<IReadOnlyDictionary<string, Airport>> AirportsAsync(string? lang, CancellationToken ct)
    {
        var market = lang switch { "sk" => "sk-sk", "de" => "de-de", _ => "en-gb" };
        return (await cache.SharedAsync($"wizz:airports:{market}", OldLife, ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(12);
            using var doc = await AskAsync($"asset/map?languageCode={market}", ct);
            var result = new Dictionary<string, Airport>();
            foreach (var a in doc.RootElement.GetProperty("cities").EnumerateArray())
            {
                if (a.GetProperty("isFakeStation").GetBoolean()) continue;   // "London, all airports" and the like
                string code = Text(a, "iata"), country = Text(a, "countryCode").ToUpperInvariant();
                result[code] = new Airport(code, Text(a, "shortName").Split('\n')[0].Trim(), country, a.GetProperty("latitude").GetDouble(), a.GetProperty("longitude").GetDouble(),
                    [], Zone(code, country), ["W6"]);
            }
            return (IReadOnlyDictionary<string, Airport>)result;
        }))!;
    }

    /// <summary>Everywhere Wizz Air flies from an airport, with the lowest price and the flight times.</summary>
    public async Task<IReadOnlyDictionary<string, WizzRoute>> RoutesAsync(string from, CancellationToken ct) =>
        (await TripsAsync(from, true, "anytime", null, null, ct)).ToDictionary(t => t.To, t => new WizzRoute(t.To, t.Out.Amount, t.Out.Currency, t.Out.Minutes, t.Back!.Minutes));

    /// <summary>
    /// One trip to every place at once: the cheapest at any time for a length of stay ("anytime", "1-3 days", "4-8 days"),
    /// or the one on exactly the given days.
    /// </summary>
    public async Task<List<WizzTrip>> TripsAsync(string from, bool isReturn, string stay, DateOnly? leave, DateOnly? back, CancellationToken ct) =>
        (await cache.SharedAsync($"wizz:trips:{from}:{isReturn}:{stay}:{leave}:{back}", OldLife, ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = PriceLife;
            if (!(await AirportsAsync("en", ct)).ContainsKey(from)) return [];
            using var doc = await AskAsync("search/SmartSearchCheapFlights", ct, new
            {
                arrivalStations = (string[]?)null, departureStations = new[] { from }, tripDuration = stay, isReturnFlight = isReturn, stdPlan = (int[]?)null, pax = 1,
                dateFilterType = leave == null ? "Flexible" : "Exact", departureDate = leave?.ToString("yyyy-MM-dd"), returnDate = back?.ToString("yyyy-MM-dd"),
            });
            return doc.RootElement.GetProperty("items").EnumerateArray().Select(i => new WizzTrip(Text(i.GetProperty("outboundFlight"), "arrivalStation"),
                One(i.GetProperty("outboundFlight"))!, One(i.GetProperty("inboundFlight")))).Where(t => t.Back != null || !isReturn).DistinctBy(t => t.To).ToList();
        }))!;

    static WizzFlight? One(JsonElement f) => f.ValueKind != JsonValueKind.Object ? null
        : new WizzFlight(Text(f, "std")[..19], f.GetProperty("regularPrice").GetProperty("amount").GetDecimal(), Text(f.GetProperty("regularPrice"), "currencyCode"), f.GetProperty("flightDurationMinutes").GetInt32());

    /// <summary>
    /// The price of each day on a route, there or back. <paramref name="home"/> is where the traveller lives:
    /// Wizz Air charges a return trip in the currency of the first airport.
    /// </summary>
    public async Task<List<WizzDay>> DaysAsync(string home, string place, bool back, DateOnly first, DateOnly last, bool knownOnly, CancellationToken ct)
    {
        if (!(await RoutesAsync(home, ct)).ContainsKey(place)) return [];
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        if (first < today) first = today;
        // Blocks start with a month, so a search and the calendar of that month share one answer.
        DateOnly MonthStart(DateOnly d) => new DateOnly(d.Year, d.Month, 1) is var m && m > today ? m : today;
        var blocks = new List<DateOnly> { MonthStart(first) };
        while (blocks[^1].AddDays(Block - 1) < last) blocks.Add(MonthStart(blocks[^1].AddDays(Block)));
        if (knownOnly) blocks.RemoveAll(b => !cache.TryGetValue(BlockKey(home, place, b), out _));
        var found = await Task.WhenAll(blocks.Select(b => BlockAsync(home, place, b, ct)));
        string from = $"{first:yyyy-MM-dd}", to = $"{last:yyyy-MM-dd}";
        return [.. found.SelectMany(f => back ? f.Back : f.Out).Where(d => string.CompareOrdinal(d.Date, from) >= 0 && string.CompareOrdinal(d.Date, to) <= 0)];
    }

    static string BlockKey(string home, string place, DateOnly start) => $"wizz:days:{home}:{place}:{start:yyyy-MM-dd}";

    /// <summary>One answer covers both ways, so whoever asks for the same block at the same time shares it.</summary>
    async Task<(List<WizzDay> Out, List<WizzDay> Back)> BlockAsync(string home, string place, DateOnly start, CancellationToken ct)
    {
        return await cache.SharedAsync(BlockKey(home, place, start), OldLife, ct, (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = PriceLife;
            return FetchAsync(home, place, start, ct);
        });
    }

    async Task<(List<WizzDay>, List<WizzDay>)> FetchAsync(string home, string place, DateOnly start, CancellationToken ct)
    {
        object Way(string a, string b) => new { departureStation = a, arrivalStation = b, from = $"{start:yyyy-MM-dd}", to = $"{start.AddDays(Block - 1):yyyy-MM-dd}" };
        try
        {
            using var doc = await AskAsync("search/timetable", ct, new
            {
                flightList = new[] { Way(home, place), Way(place, home) }, priceType = "regular", adultCount = 1, childCount = 0, infantCount = 0,
            });
            return (Read(doc, "outboundFlights", home, place), Read(doc, "returnFlights", place, home));
        }
        catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.BadRequest) { return ([], []); }   // not on sale then
    }

    static List<WizzDay> Read(JsonDocument doc, string part, string from, string to)
    {
        var days = new List<WizzDay>();
        if (!doc.RootElement.TryGetProperty(part, out var list) || list.ValueKind != JsonValueKind.Array) return days;
        foreach (var f in list.EnumerateArray())
        {
            // Wizz Air also offers other airports of the same city. Those have their own entry in our list.
            if (Text(f, "departureStation") != from || Text(f, "arrivalStation") != to || Text(f, "priceType") != "price") continue;
            var price = f.GetProperty("price");
            var departs = f.GetProperty("departureDates").EnumerateArray().Select(d => d.GetString()![..19]).Order().ToArray();
            if (departs.Length == 0 || price.GetProperty("amount").GetDecimal() <= 0) continue;
            days.Add(new WizzDay(departs[0][..10], departs, price.GetProperty("amount").GetDecimal(), Text(price, "currencyCode"),
                departs.Length == 1 && !f.GetProperty("hasMacFlight").GetBoolean()));
        }
        return days;
    }

    /// <summary>How much one euro is in each currency, from open.er-api.com, refreshed once a day.</summary>
    public async Task<decimal> ConvertAsync(decimal amount, string from, string to, CancellationToken ct)
    {
        if (from == to) return amount;
        var rates = (await cache.SharedAsync("rates", OldLife, ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6);
            using var client = http.CreateClient(Courier.HttpName);
            using var doc = JsonDocument.Parse(await client.GetStringAsync("https://open.er-api.com/v6/latest/EUR", ct));
            return doc.RootElement.GetProperty("rates").EnumerateObject().ToDictionary(r => r.Name, r => r.Value.GetDecimal());
        }))!;
        if (!rates.TryGetValue(from, out var a) || !rates.TryGetValue(to, out var b)) throw new HttpRequestException($"No exchange rate for {from}.");
        return Math.Round(amount / a * b, 2);
    }

    static string Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";

    // Wizz Air does not give time zones. Only a few places differ from the rest of their country.
    static string Zone(string code, string country) => code switch
    {
        "FNC" => "Atlantic/Madeira",
        "TFS" or "TFN" or "LPA" or "ACE" or "FUE" => "Atlantic/Canary",
        _ => country switch
        {
            "AL" => "Europe/Tirane", "AM" => "Asia/Yerevan", "AT" => "Europe/Vienna", "AZ" => "Asia/Baku", "BA" => "Europe/Sarajevo", "BE" => "Europe/Brussels",
            "BG" => "Europe/Sofia", "CH" => "Europe/Zurich", "CY" => "Asia/Nicosia", "CZ" => "Europe/Prague", "DE" => "Europe/Berlin", "DK" => "Europe/Copenhagen",
            "EE" => "Europe/Tallinn", "EG" => "Africa/Cairo", "ES" => "Europe/Madrid", "FI" => "Europe/Helsinki", "FR" => "Europe/Paris", "GB" => "Europe/London",
            "GE" => "Asia/Tbilisi", "GR" => "Europe/Athens", "HR" => "Europe/Zagreb", "HU" => "Europe/Budapest", "IE" => "Europe/Dublin", "IL" => "Asia/Jerusalem",
            "IS" => "Atlantic/Reykjavik", "IT" => "Europe/Rome", "JO" => "Asia/Amman", "KZ" => "Asia/Almaty", "LT" => "Europe/Vilnius", "LU" => "Europe/Luxembourg",
            "LV" => "Europe/Riga", "MA" => "Africa/Casablanca", "MD" => "Europe/Chisinau", "ME" => "Europe/Podgorica", "MK" => "Europe/Skopje", "MT" => "Europe/Malta",
            "NL" => "Europe/Amsterdam", "NO" => "Europe/Oslo", "PL" => "Europe/Warsaw", "PT" => "Europe/Lisbon", "RO" => "Europe/Bucharest", "RS" or "XK" => "Europe/Belgrade",
            "SA" => "Asia/Riyadh", "SE" => "Europe/Stockholm", "SI" => "Europe/Ljubljana", "SK" => "Europe/Bratislava", "TR" => "Europe/Istanbul", "AE" => "Asia/Dubai",
            "UA" => "Europe/Kyiv", "UZ" => "Asia/Tashkent", "KW" => "Asia/Kuwait", "BH" => "Asia/Bahrain", "OM" => "Asia/Muscat",
            _ => "",
        },
    };
}
