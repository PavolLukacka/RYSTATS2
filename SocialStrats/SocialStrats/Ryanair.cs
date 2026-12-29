using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.Extensions.Caching.Memory;

record Airport(string Code, string Name, string Country, double Lat, double Lng, string[] Aliases, string TimeZone);
record Leg(string Departs, string Arrives, int? Minutes, decimal Price, string Flight);
record Fare(string From, string To, string City, string Country, double Lat, double Lng, int Km,
    decimal Price, string Currency, Leg Out, Leg? Back, int? Nights, string Home);
record DayFare(string Date, string Departs, string Arrives, decimal Price);
record Flight(string Departs, string Arrives, string Number, int? Minutes, decimal? Price);
record FareQuery(DateOnly Start, DateOnly End, DateOnly BackBy, bool Return, int NightsMin, int NightsMax,
    string OutDays, string BackDays, string Currency, LegTimes Out, LegTimes Back);

/// <summary>A span of the day in minutes, both ends included. 0 to 1440 means any time.</summary>
record struct Span(int From, int To)
{
    public static readonly Span Any = new(0, 1440);
    public readonly bool IsAny => this == Any;
    public readonly bool Has(int minute) => minute >= From && minute <= To;
}

/// <summary>When a flight may take off and land, in local time at each airport.</summary>
record struct LegTimes(Span Departs, Span Arrives)
{
    public static readonly LegTimes Any = new(Span.Any, Span.Any);
    public readonly bool Fits(string departs, string arrives) => Departs.Has(MinuteOf(departs)) && Arrives.Has(MinuteOf(arrives));

    static int MinuteOf(string iso) => int.Parse(iso.AsSpan(11, 2)) * 60 + int.Parse(iso.AsSpan(14, 2));

    /// <summary>
    /// Ryanair can only filter by take-off. This turns the wanted landing times into take-off times for a route
    /// whose clock moves on by <paramref name="shift"/> minutes in the air. Landing just after midnight can need two spans.
    /// </summary>
    public readonly IEnumerable<Span> TakeOffs(int shift)
    {
        if (Arrives.IsAny) { yield return Departs; yield break; }
        foreach (var day in (int[])[0, 1440])
        {
            int from = Math.Max(Departs.From, Arrives.From - shift + day), to = Math.Min(Departs.To, Arrives.To - shift + day);
            if (from <= to && from < 1440) yield return new Span(from, to);   // 24:00 is not a time Ryanair knows
        }
    }
}

/// <summary>Ryanair told us to stop asking for now.</summary>
class Refused() : Exception("Ryanair refuses requests for now.");

/// <summary>Reads Ryanair's public, unofficial fare endpoints. No key is needed.</summary>
class Ryanair(IHttpClientFactory http, IMemoryCache cache)
{
    public const string HttpName = "ryanair";
    const string Fares = "https://services-api.ryanair.com/farfnd/v4";
    const int MaxPages = 15;
    static readonly TimeSpan FareLife = TimeSpan.FromMinutes(15);

    // Ryanair blocks whoever asks too fast. All visitors together get a short burst, then a steady pace.
    readonly SemaphoreSlim gate = new(6);
    readonly TokenBucketRateLimiter pace = new(new()
    {
        TokenLimit = 40, TokensPerPeriod = 2, ReplenishmentPeriod = TimeSpan.FromMilliseconds(250), QueueLimit = 400,
    });
    // Background work gets half of that pace, so someone who clicks never waits behind it.
    readonly TokenBucketRateLimiter slowPace = new(new()
    {
        TokenLimit = 10, TokensPerPeriod = 1, ReplenishmentPeriod = TimeSpan.FromMilliseconds(250), QueueLimit = 400,
    });
    static readonly AsyncLocal<bool> Quiet = new();
    /// <summary>Marks everything the current request asks for as background work.</summary>
    public static void WorkQuietly() => Quiet.Value = true;

    // After a refusal nothing is sent for a while. Asking again at once would only make the block longer.
    static readonly TimeSpan Rest = TimeSpan.FromMinutes(5);
    DateTime restUntil = DateTime.MinValue;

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
            entry.AbsoluteExpirationRelativeToNow = FareLife;
            if (q.Out.Arrives.IsAny && q.Back.Arrives.IsAny)
                return await ReadFaresAsync(home, airports, q, q.Out.Departs, q.Back.Departs, "", ct);

            // Landing times: learn how long each route takes, then ask for the matching take-off times.
            // Routes that take equally long share one request.
            var routes = await FaresAsync(origin, q with { Out = LegTimes.Any, Back = LegTimes.Any }, lang, ct);
            var groups = routes.GroupBy(f => (Out: Shift(f.Out), Back: f.Back == null ? 0 : Shift(f.Back)));
            var found = await Task.WhenAll(groups.Select(async g =>
            {
                var wanted = g.Select(f => f.To).ToHashSet();
                var fares = new List<Fare>();
                // A flight can be a few minutes slower than usual and miss the landing time. If that was the cheapest one,
                // ask again with a little margin.
                foreach (var margin in (int[])[0, 15])
                {
                    if (wanted.Count == 0) break;
                    var codes = string.Join(',', wanted);
                    var answers = await Task.WhenAll(
                        from o in Tighten(q.Out.TakeOffs(g.Key.Out), margin)
                        from i in q.Return ? Tighten(q.Back.TakeOffs(g.Key.Back), margin) : [Span.Any]
                        select ReadFaresAsync(home, airports, q, o, i, codes, ct));
                    var all = answers.SelectMany(x => x).ToList();
                    var good = all.Where(f => q.Out.Fits(f.Out.Departs, f.Out.Arrives) && (f.Back == null || q.Back.Fits(f.Back.Departs, f.Back.Arrives)))
                        .GroupBy(f => f.To).Select(x => x.MinBy(f => f.Price)!).ToList();
                    fares.AddRange(good);
                    wanted = all.Select(f => f.To).Except(good.Select(f => f.To)).ToHashSet();
                }
                return fares;
            }));
            return found.SelectMany(x => x).ToList();
        }))!;
    }

    /// <summary>
    /// The cheapest trip to one place that leaves from one of the airports and lands at another one, or null when an
    /// ordinary return is at least as cheap. Ryanair cannot search these, so the trip is put together from single flights.
    /// It is asked for one place at a time, because each answer takes about ten requests.
    /// </summary>
    public async Task<Fare?> MixedAsync(string[] origins, string place, FareQuery q, string? lang, CancellationToken ct)
    {
        if (!q.Return || origins.Length < 2 || origins.Contains(place)) return null;
        return await cache.GetOrCreateAsync($"mixed:{string.Join(',', origins)}:{place}:{lang}:{q}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = FareLife;
            var airports = await AirportsAsync(lang, ct);
            if (!airports.TryGetValue(place, out var there)) throw new BadInput("Ryanair does not fly there.");
            var ordinary = (await Task.WhenAll(origins.Select(o => FaresAsync(o, q, lang, ct)))).SelectMany(f => f)
                .Where(f => f.To == place).Select(f => f.Price).DefaultIfEmpty(decimal.MaxValue).Min();

            // The cheapest single flights each way, on any suitable day. Together they are the least a mixed trip can cost,
            // so only pairs that beat the ordinary return need a closer look.
            var single = q with { Return = false, Back = LegTimes.Any, BackDays = "" };
            var homeQuery = single with { End = q.BackBy, OutDays = q.BackDays };
            var outbound = await Task.WhenAll(origins.Select(o => ReadFaresAsync(airports[o], airports, single, q.Out.Departs, Span.Any, place, ct)));
            var homeward = await ReadFaresAsync(there, airports, homeQuery, q.Back.Departs, Span.Any, string.Join(',', origins), ct);
            var promising = (from o in outbound.SelectMany(f => f)
                             from h in homeward
                             where h.To != o.From && o.Price + h.Price < ordinary
                             orderby o.Price + h.Price
                             select (Leave: o.From, Home: h.To)).Take(3);

            var trips = await PairAsync(promising.ToList(), there, airports, q, ct);
            return trips.Where(f => f.Price < ordinary).MinBy(f => f.Price);
        });
    }

    /// <summary>The cheapest trip to one place for every pair of the airports: leave from one, land at any.</summary>
    public async Task<List<Fare>> CombinationsAsync(string[] origins, string place, FareQuery q, string? lang, CancellationToken ct)
    {
        if (!q.Return || origins.Contains(place)) return [];
        return (await cache.GetOrCreateAsync($"pairs:{string.Join(',', origins)}:{place}:{lang}:{q}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = FareLife;
            var airports = await AirportsAsync(lang, ct);
            if (!airports.TryGetValue(place, out var there)) throw new BadInput("Ryanair does not fly there.");
            return await PairAsync([.. from o in origins from h in origins select (o, h)], there, airports, q, ct);
        }))!;
    }

    /// <summary>A day on which a flight may suit. Until <see cref="Fare"/> is known, its price is only the least it can be.</summary>
    class DayOption(string date, decimal least, DayFare? fare, List<Flight> others)
    {
        public readonly int Number = Day(date).DayNumber;
        public string Date => date;
        public decimal? Least = least;          // null when nothing on this day can be booked
        public DayFare? Fare = fare;
        public List<Flight> Others => others;
    }

    async Task<List<Fare>> PairAsync(List<(string Leave, string Home)> pairs, Airport there, IReadOnlyDictionary<string, Airport> airports, FareQuery q, CancellationToken ct)
    {
        var outs = pairs.Select(p => p.Leave).Distinct().ToDictionary(o => o, o => OptionsAsync(o, there.Code, q.Start, q.End, q.OutDays, q.Out, q.Currency, ct));
        var backs = pairs.Select(p => p.Home).Distinct().ToDictionary(h => h, h => OptionsAsync(there.Code, h, q.Start, q.BackBy, q.BackDays, q.Back, q.Currency, ct));
        await Task.WhenAll([.. outs.Values, .. backs.Values]);

        var trips = new List<Fare>();
        foreach (var (leave, home) in pairs)
        {
            var back = (await backs[home]).ToLookup(b => b.Number);
            while (true)
            {
                var best = (from o in await outs[leave]
                            where o.Least != null
                            from nights in Enumerable.Range(q.NightsMin, q.NightsMax - q.NightsMin + 1)
                            from b in back[o.Number + nights]
                            where b.Least != null && (o.Fare == null || b.Fare == null || string.CompareOrdinal(b.Fare.Departs, o.Fare.Arrives) > 0)
                            orderby o.Least + b.Least, o.Number
                            select (Out: o, Back: b)).FirstOrDefault();
                if (best.Out == null) break;
                // Look up real prices only for days that could be the cheapest. That saves most of the requests.
                if (best.Out.Fare == null) { await SettleAsync(best.Out, leave, there.Code, q.Currency, ct); continue; }
                if (best.Back.Fare == null) { await SettleAsync(best.Back, there.Code, home, q.Currency, ct); continue; }
                Airport from = airports[leave], to = airports[home];
                trips.Add(new Fare(from.Code, there.Code, there.Name, there.Country, there.Lat, there.Lng, (int)Math.Round(Km(from, there)),
                    best.Out.Fare.Price + best.Back.Fare.Price, q.Currency, AsLeg(best.Out.Fare, from, there), AsLeg(best.Back.Fare, there, to),
                    best.Back.Number - best.Out.Number, to.Code));
                break;
            }
        }
        return trips;

        static Leg AsLeg(DayFare d, Airport from, Airport to) => new(d.Departs, d.Arrives, Minutes(d.Departs, from.TimeZone, d.Arrives, to.TimeZone), d.Price, "");
    }

    async Task<List<DayOption>> OptionsAsync(string from, string to, DateOnly first, DateOnly last, string weekdays, LegTimes times, string currency, CancellationToken ct)
    {
        var months = new List<DateOnly>();
        for (var m = new DateOnly(first.Year, first.Month, 1); m <= last; m = m.AddMonths(1)) months.Add(m);
        var found = await Task.WhenAll(months.Select(async m =>
        {
            var days = (await CalendarAsync(from, to, m, currency, LegTimes.Any, ct)).Where(d => Day(d.Date) >= first && Day(d.Date) <= last
                && (weekdays == "" || weekdays.Split(',').Contains(Day(d.Date).DayOfWeek.ToString().ToUpperInvariant()))).ToList();
            var timetable = days.All(d => times.Fits(d.Departs, d.Arrives)) ? [] : await TimetableAsync(from, to, m, ct);
            return days.Select(d => times.Fits(d.Departs, d.Arrives)
                    ? new DayOption(d.Date, d.Price, d, [])
                    : new DayOption(d.Date, d.Price, null, [.. timetable.Where(f => f.Departs.StartsWith(d.Date) && times.Fits(f.Departs, f.Arrives))]))
                .Where(o => o.Fare != null || o.Others.Count > 0);
        }));
        return [.. found.SelectMany(x => x)];
    }

    async Task SettleAsync(DayOption day, string from, string to, string currency, CancellationToken ct)
    {
        var priced = await Task.WhenAll(day.Others.Select(f => PriceAsync(from, to, f, currency, ct)));
        var best = priced.Where(f => f.Price != null).MinBy(f => f.Price);
        day.Least = best?.Price;
        day.Fare = best == null ? null : new DayFare(day.Date, best.Departs, best.Arrives, best.Price!.Value);
    }

    static IEnumerable<Span> Tighten(IEnumerable<Span> spans, int by) =>
        spans.Select(s => new Span(s.From + by, s.To - by)).Where(s => s.From <= s.To && s.From < 1440);

    async Task<List<Fare>> ReadFaresAsync(Airport home, IReadOnlyDictionary<string, Airport> airports, FareQuery q,
        Span takeOff, Span backTakeOff, string onlyTo, CancellationToken ct)
    {
        var url = $"{Fares}/{(q.Return ? "roundTripFares" : "oneWayFares")}?departureAirportIataCode={home.Code}" +
                  $"&outboundDepartureDateFrom={q.Start:yyyy-MM-dd}&outboundDepartureDateTo={q.End:yyyy-MM-dd}" +
                  $"&currency={q.Currency}&market=en-gb{Times("outbound", takeOff)}";
        if (onlyTo != "") url += $"&arrivalAirportIataCodes={onlyTo}";
        if (q.OutDays != "") url += $"&outboundDepartureDaysOfWeek={q.OutDays}";
        if (q.Return)
        {
            url += $"&inboundDepartureDateFrom={q.Start:yyyy-MM-dd}&inboundDepartureDateTo={q.BackBy:yyyy-MM-dd}" +
                   $"&durationFrom={q.NightsMin}&durationTo={q.NightsMax}{Times("inbound", backTakeOff)}";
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
    }

    static string Times(string leg, Span s) =>
        s.IsAny ? "" : $"&{leg}DepartureTimeFrom={Clock(s.From)}&{leg}DepartureTimeTo={Clock(Math.Min(s.To, 1439))}";
    static string Clock(int minute) => $"{minute / 60:00}:{minute % 60:00}";

    /// <summary>The cheapest flight that fits the wanted times on each day of a month, for one route.</summary>
    public async Task<List<DayFare>> CalendarAsync(string from, string to, DateOnly month, string currency, LegTimes times, CancellationToken ct) =>
        (await cache.GetOrCreateAsync($"calendar:{from}:{to}:{month:yyyy-MM}:{currency}:{times}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = FareLife;
            if (times != LegTimes.Any)
            {
                var cheapest = (await CalendarAsync(from, to, month, currency, LegTimes.Any, ct)).ToDictionary(d => d.Date);
                var timetable = await TimetableAsync(from, to, month, ct);
                var days = await Task.WhenAll(cheapest.Values.Select(async day =>
                {
                    if (times.Fits(day.Departs, day.Arrives)) return day;
                    // The day's cheapest flight is at the wrong time. Price the others that fit, if there are any.
                    var others = timetable.Where(f => f.Departs.StartsWith(day.Date) && times.Fits(f.Departs, f.Arrives)).ToList();
                    var priced = await Task.WhenAll(others.Select(f => PriceAsync(from, to, f, currency, ct)));
                    var best = priced.Where(f => f.Price != null).MinBy(f => f.Price);
                    return best == null ? null : new DayFare(day.Date, best.Departs, best.Arrives, best.Price!.Value);
                }));
                return days.OfType<DayFare>().ToList();
            }

            using var doc = await GetAsync($"{Fares}/oneWayFares/{from}/{to}/cheapestPerDay?outboundMonthOfDate={month:yyyy-MM-dd}&currency={currency}", ct);
            return doc.RootElement.GetProperty("outbound").GetProperty("fares").EnumerateArray()
                .Where(f => f.TryGetProperty("price", out var p) && p.ValueKind == JsonValueKind.Object
                            && !f.GetProperty("soldOut").GetBoolean() && !f.GetProperty("unavailable").GetBoolean())
                .Select(f => new DayFare(Text(f, "day"), Text(f, "departureDate"), Text(f, "arrivalDate"),
                    f.GetProperty("price").GetProperty("value").GetDecimal()))
                .ToList();
        }))!;

    /// <summary>Every flight on one day with its price. The price is null when it cannot be booked.</summary>
    public async Task<Flight[]> FlightsAsync(string from, string to, DateOnly day, string currency, CancellationToken ct)
    {
        var timetable = await TimetableAsync(from, to, new DateOnly(day.Year, day.Month, 1), ct);
        return await Task.WhenAll(timetable.Where(f => f.Departs.StartsWith($"{day:yyyy-MM-dd}"))
            .OrderBy(f => f.Departs).Select(f => PriceAsync(from, to, f, currency, ct)));
    }

    async Task<Flight> PriceAsync(string from, string to, Flight f, string currency, CancellationToken ct) =>
        (await cache.GetOrCreateAsync($"flight:{from}:{to}:{f.Departs}:{currency}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = FareLife;
            string day = f.Departs[..10], time = f.Departs[11..16];
            using var doc = await GetAsync($"{Fares}/oneWayFares?departureAirportIataCode={from}&arrivalAirportIataCode={to}" +
                $"&outboundDepartureDateFrom={day}&outboundDepartureDateTo={day}&outboundDepartureTimeFrom={time}&outboundDepartureTimeTo={time}" +
                $"&currency={currency}&market=en-gb", ct);
            foreach (var fare in doc.RootElement.GetProperty("fares").EnumerateArray())
            {
                var o = fare.GetProperty("outbound");
                return f with { Arrives = Text(o, "arrivalDate"), Price = o.GetProperty("price").GetProperty("value").GetDecimal() };
            }
            return f;
        }))!;

    /// <summary>The published timetable for a month. It has times but no prices.</summary>
    async Task<List<Flight>> TimetableAsync(string from, string to, DateOnly month, CancellationToken ct)
    {
        var airports = await AirportsAsync("en", ct);
        if (!airports.TryGetValue(from, out var a) || !airports.TryGetValue(to, out var b)) throw new BadInput("Ryanair does not fly there.");
        return (await cache.GetOrCreateAsync($"timetable:{from}:{to}:{month:yyyy-MM}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(3);
            var flights = new List<Flight>();
            try
            {
                using var doc = await GetAsync($"https://services-api.ryanair.com/timtbl/3/schedules/{from}/{to}/years/{month.Year}/months/{month.Month}", ct);
                foreach (var d in doc.RootElement.GetProperty("days").EnumerateArray())
                foreach (var f in d.GetProperty("flights").EnumerateArray())
                {
                    var day = new DateOnly(month.Year, month.Month, d.GetProperty("day").GetInt32());
                    string leaves = Text(f, "departureTime"), lands = Text(f, "arrivalTime");
                    // Landing far "before" take-off means the next day. A little before is only a time zone.
                    var nextDay = TimeOnly.ParseExact(leaves, "HH:mm") - TimeOnly.ParseExact(lands, "HH:mm") is var gap
                                  && string.CompareOrdinal(lands, leaves) < 0 && gap > TimeSpan.FromHours(3);
                    string departs = $"{day:yyyy-MM-dd}T{leaves}:00", arrives = $"{(nextDay ? day.AddDays(1) : day):yyyy-MM-dd}T{lands}:00";
                    flights.Add(new Flight(departs, arrives, Text(f, "carrierCode") + Text(f, "number"),
                        Minutes(departs, a.TimeZone, arrives, b.TimeZone), null));
                }
            }
            catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.NotFound) { /* no flights that month */ }
            return flights;
        }))!;
    }

    /// <summary>How far the local clock moves on between take-off and landing.</summary>
    static int Shift(Leg leg) =>
        (int)(DateTime.Parse(leg.Arrives, CultureInfo.InvariantCulture) - DateTime.Parse(leg.Departs, CultureInfo.InvariantCulture)).TotalMinutes;

    static Fare? ReadFare(JsonElement f, Airport home, IReadOnlyDictionary<string, Airport> airports, string currency)
    {
        var o = f.GetProperty("outbound");
        if (!airports.TryGetValue(Text(o.GetProperty("arrivalAirport"), "iataCode"), out var there)) return null;
        var outLeg = ReadLeg(o, home, there);
        var back = f.TryGetProperty("inbound", out var i) && i.ValueKind == JsonValueKind.Object ? ReadLeg(i, there, home) : null;
        int? nights = back == null ? null : Day(back.Departs).DayNumber - Day(outLeg.Departs).DayNumber;
        return new Fare(home.Code, there.Code, there.Name, there.Country, there.Lat, there.Lng, (int)Math.Round(Km(home, there)),
            outLeg.Price + (back?.Price ?? 0), currency, outLeg, back, nights, home.Code);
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
        if (DateTime.UtcNow < restUntil) throw new Refused();
        if (Quiet.Value) (await slowPace.AcquireAsync(1, ct)).Dispose();
        using var lease = await pace.AcquireAsync(1, ct);
        if (!lease.IsAcquired) throw new HttpRequestException("Too many requests are waiting.");
        await gate.WaitAsync(ct);
        try
        {
            if (DateTime.UtcNow < restUntil) throw new Refused();
            using var client = http.CreateClient(HttpName);
            for (var attempt = 1; ; attempt++)
            {
                using var response = await client.GetAsync(url, ct);
                if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)
                {
                    restUntil = DateTime.UtcNow + Rest;
                    throw new Refused();
                }
                if (attempt < 3 && (int)response.StatusCode >= 500)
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
