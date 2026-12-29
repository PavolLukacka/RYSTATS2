using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

record Airport(string Code, string Name, string Country, double Lat, double Lng, string[] Aliases, string TimeZone);
record Leg(string Departs, string Arrives, int? Minutes, decimal Price, string Flight);
record Fare(string From, string To, string City, string Country, double Lat, double Lng, int Km,
    decimal Price, string Currency, Leg Out, Leg? Back, int? Nights);
record DayFare(string Date, string Departs, string Arrives, decimal Price);
record FareQuery(DateOnly Start, DateOnly End, bool Return, int NightsMin, int NightsMax, string OutDays, string BackDays, string Currency);

/// <summary>Reads Ryanair's public, unofficial fare endpoints. No key is needed.</summary>
class Ryanair(IHttpClientFactory http, IMemoryCache cache)
{
    public const string HttpName = "ryanair";
    const string Fares = "https://services-api.ryanair.com/farfnd/v4";
    const int MaxPages = 15;

    // Keeps us from flooding Ryanair when several visitors search at once.
    readonly SemaphoreSlim gate = new(8);

    public async Task<IReadOnlyDictionary<string, Airport>> AirportsAsync(string? lang, CancellationToken ct)
    {
        // Ryanair has no Slovak airport list (it answers 404), so everything but German uses English.
        lang = lang == "de" ? "de" : "en";
        return (await cache.GetOrCreateAsync($"airports:{lang}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(12);
            using var doc = await GetAsync($"https://www.ryanair.com/api/views/locate/3/airports/{lang}/active", ct);
            var result = new Dictionary<string, Airport>();
            foreach (var a in doc.RootElement.EnumerateArray())
            {
                if (!a.TryGetProperty("coordinates", out var c)) continue;
                var code = Text(a, "iataCode");
                result[code] = new Airport(code, Text(a, "name"), Text(a, "countryCode").ToUpperInvariant(),
                    c.GetProperty("latitude").GetDouble(), c.GetProperty("longitude").GetDouble(),
                    a.TryGetProperty("aliases", out var al) ? [.. al.EnumerateArray().Select(x => x.GetString() ?? "")] : [],
                    Text(a, "timeZone"));
            }
            return (IReadOnlyDictionary<string, Airport>)result;
        }))!;
    }

    /// <summary>The cheapest fare to every destination from one airport.</summary>
    public async Task<List<Fare>> FaresAsync(string origin, FareQuery q, string? lang, CancellationToken ct)
    {
        var airports = await AirportsAsync(lang, ct);
        if (!airports.TryGetValue(origin, out var home)) throw new BadInput($"Ryanair does not fly from {origin}.");

        return (await cache.GetOrCreateAsync($"fares:{origin}:{lang}:{q}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            var url = $"{Fares}/{(q.Return ? "roundTripFares" : "oneWayFares")}?departureAirportIataCode={origin}" +
                      $"&outboundDepartureDateFrom={q.Start:yyyy-MM-dd}&outboundDepartureDateTo={q.End:yyyy-MM-dd}" +
                      $"&currency={q.Currency}&market=en-gb";
            if (q.OutDays != "") url += $"&outboundDepartureDaysOfWeek={q.OutDays}";
            if (q.Return)
            {
                url += $"&inboundDepartureDateFrom={q.Start:yyyy-MM-dd}&inboundDepartureDateTo={q.End.AddDays(q.NightsMax):yyyy-MM-dd}" +
                       $"&durationFrom={q.NightsMin}&durationTo={q.NightsMax}";
                if (q.BackDays != "") url += $"&inboundDepartureDaysOfWeek={q.BackDays}";
            }

            var best = new Dictionary<string, Fare>();
            for (int? page = 0; page is < MaxPages;)
            {
                using var doc = await GetAsync($"{url}&pageNumber={page}", ct);
                foreach (var f in doc.RootElement.GetProperty("fares").EnumerateArray())
                {
                    var fare = ReadFare(f, home, airports, q.Currency);
                    if (fare != null && (!best.TryGetValue(fare.To, out var known) || fare.Price < known.Price)) best[fare.To] = fare;
                }
                page = doc.RootElement.TryGetProperty("nextPage", out var n) && n.ValueKind == JsonValueKind.Number && n.GetInt32() > page
                    ? n.GetInt32() : null;
            }
            return best.Values.ToList();
        }))!;
    }

    /// <summary>The cheapest flight on each day of a month, for one route.</summary>
    public async Task<List<DayFare>> CalendarAsync(string from, string to, DateOnly month, string currency, CancellationToken ct) =>
        (await cache.GetOrCreateAsync($"calendar:{from}:{to}:{month:yyyy-MM}:{currency}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            using var doc = await GetAsync($"{Fares}/oneWayFares/{from}/{to}/cheapestPerDay?outboundMonthOfDate={month:yyyy-MM-dd}&currency={currency}", ct);
            return doc.RootElement.GetProperty("outbound").GetProperty("fares").EnumerateArray()
                .Where(f => f.TryGetProperty("price", out var p) && p.ValueKind == JsonValueKind.Object
                            && !f.GetProperty("soldOut").GetBoolean() && !f.GetProperty("unavailable").GetBoolean())
                .Select(f => new DayFare(Text(f, "day"), Text(f, "departureDate"), Text(f, "arrivalDate"),
                    f.GetProperty("price").GetProperty("value").GetDecimal()))
                .ToList();
        }))!;

    static Fare? ReadFare(JsonElement f, Airport home, IReadOnlyDictionary<string, Airport> airports, string currency)
    {
        var o = f.GetProperty("outbound");
        if (!airports.TryGetValue(Text(o.GetProperty("arrivalAirport"), "iataCode"), out var there)) return null;
        var outLeg = ReadLeg(o, home, there);
        var back = f.TryGetProperty("inbound", out var i) && i.ValueKind == JsonValueKind.Object ? ReadLeg(i, there, home) : null;
        int? nights = back == null ? null : Day(back.Departs).DayNumber - Day(outLeg.Departs).DayNumber;
        return new Fare(home.Code, there.Code, there.Name, there.Country, there.Lat, there.Lng, (int)Math.Round(Km(home, there)),
            outLeg.Price + (back?.Price ?? 0), currency, outLeg, back, nights);
    }

    static Leg ReadLeg(JsonElement leg, Airport from, Airport to)
    {
        string departs = Text(leg, "departureDate"), arrives = Text(leg, "arrivalDate");
        return new Leg(departs, arrives, Minutes(departs, from.TimeZone, arrives, to.TimeZone),
            leg.GetProperty("price").GetProperty("value").GetDecimal(), Text(leg, "flightNumber"));
    }

    // Times are local to each airport, so the real flight time needs both time zones.
    static int? Minutes(string departs, string fromZone, string arrives, string toZone)
    {
        if (!TimeZoneInfo.TryFindSystemTimeZoneById(fromZone, out var a) || !TimeZoneInfo.TryFindSystemTimeZoneById(toZone, out var b)) return null;
        DateTime d = DateTime.Parse(departs, CultureInfo.InvariantCulture), r = DateTime.Parse(arrives, CultureInfo.InvariantCulture);
        return (int)((r - b.GetUtcOffset(r)) - (d - a.GetUtcOffset(d))).TotalMinutes;
    }

    static DateOnly Day(string iso) => DateOnly.ParseExact(iso[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture);

    static double Km(Airport a, Airport b)
    {
        static double Rad(double deg) => deg * Math.PI / 180;
        var h = Math.Pow(Math.Sin(Rad(b.Lat - a.Lat) / 2), 2)
                + Math.Cos(Rad(a.Lat)) * Math.Cos(Rad(b.Lat)) * Math.Pow(Math.Sin(Rad(b.Lng - a.Lng) / 2), 2);
        return 2 * 6371 * Math.Asin(Math.Sqrt(h));
    }

    static string Text(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";

    async Task<JsonDocument> GetAsync(string url, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            using var client = http.CreateClient(HttpName);
            for (var attempt = 1; ; attempt++)
            {
                using var response = await client.GetAsync(url, ct);
                if (attempt < 3 && (response.StatusCode == HttpStatusCode.TooManyRequests || (int)response.StatusCode >= 500))
                {
                    await Task.Delay(400 * attempt + Random.Shared.Next(200), ct);
                    continue;
                }
                response.EnsureSuccessStatusCode();
                return await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
            }
        }
        finally
        {
            gate.Release();
        }
    }
}
