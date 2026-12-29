using Microsoft.Extensions.Caching.Memory;
using static Ryanair;

/// <summary>People from different airports who land and leave on the same days, one trip each.</summary>
record Meeting(Fare[] Trips, decimal Price);
/// <summary>One trip through two cities: there, on to the second one, and home.</summary>
record Tour(Fare[] Flights, decimal Price);
record WizzStart(Fare[] Fares, string[] Places, bool Complete);

/// <summary>Puts the airlines together: one airport list, one calendar, and trips that may mix airports and airlines.</summary>
class Planner(Ryanair ryanair, Wizz wizz, IMemoryCache cache, ILogger<Planner> log)
{
    /// <summary>Turns away airports nobody flies to, before any airline is asked about them.</summary>
    public async Task CheckAsync(string[] codes, CancellationToken ct)
    {
        var known = await AirportsAsync("en", ct);
        if (codes.FirstOrDefault(c => !known.ContainsKey(c)) is { } wrong) throw new BadInput($"No flights from or to {wrong}.");
    }

    public async Task<IReadOnlyDictionary<string, Airport>> AirportsAsync(string? lang, CancellationToken ct) =>
        (await cache.SharedAsync($"all-airports:{lang}", ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(12);
            var all = (await ryanair.AirportsAsync(lang, ct)).ToDictionary();
            try
            {
                foreach (var (code, a) in await wizz.AirportsAsync(lang, ct))
                    all[code] = all.TryGetValue(code, out var known) ? known with { Airlines = ["FR", "W6"], Aliases = [.. known.Aliases, a.Name] } : a;
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                log.LogWarning("Wizz Air airports are missing for now: {Message}", e.Message);
                entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(2);
            }
            return (IReadOnlyDictionary<string, Airport>)all;
        }))!;

    /// <summary>
    /// A quick first answer from Wizz Air for all places at once. Exact dates are covered completely. For longer periods it holds
    /// the trips that happen to fit, and <c>Places</c> lists what is worth asking about one by one, cheapest first.
    /// </summary>
    public async Task<WizzStart> WizzStartAsync(string from, FareQuery q, string? lang, CancellationToken ct)
    {
        const int few = 14;
        var routes = await wizz.RoutesAsync(from, ct);
        if (routes.Count == 0) return new([], [], true);
        var outMask = DayMask(q.OutDays);
        var backMask = DayMask(q.BackDays);
        var days = new List<(DateOnly Out, DateOnly? Back)>();
        for (var d = q.Start; d <= q.End && days.Count <= few; d = d.AddDays(1))
        {
            if (!OnDay(outMask, d)) continue;
            if (!q.Return) days.Add((d, null));
            else for (var n = q.NightsMin; n <= q.NightsMax; n++) if (d.AddDays(n) <= q.BackBy && OnDay(backMask, d.AddDays(n))) days.Add((d, d.AddDays(n)));
        }
        var complete = days.Count <= few && days.Count < routes.Count;
        string[] stays = !q.Return ? ["anytime"] : [.. new[] { "anytime", q.NightsMin <= 3 ? "1-3 days" : "", q.NightsMax >= 4 ? "4-8 days" : "" }.Where(x => x != "")];
        var trips = (await Task.WhenAll(complete
            ? days.Select(d => wizz.TripsAsync(from, q.Return, "anytime", d.Out, d.Back, ct))
            : stays.Select(x => wizz.TripsAsync(from, q.Return, x, null, null, ct)))).SelectMany(t => t).ToList();

        var airports = await AirportsAsync(lang, ct);
        var found = new Dictionary<string, Fare>();
        foreach (var t in trips)
        {
            if (!airports.TryGetValue(t.To, out var there)) continue;
            var go = await PriceAsync(t.Out, airports[from], there);
            var back = t.Back == null ? null : await PriceAsync(t.Back, there, airports[from]);
            var fare = MakeFare(go, back, airports[from], there, airports[from], q.Currency);
            var fits = Day(go.Date) >= q.Start && Day(go.Date) <= q.End && OnDay(outMask, Day(go.Date)) && q.Out.Fits(go.Departs, go.Arrives)
                && (back == null || (fare.Nights >= q.NightsMin && fare.Nights <= q.NightsMax && Day(back.Date) <= q.BackBy && OnDay(backMask, Day(back.Date))
                    && q.Back.Fits(back.Departs, back.Arrives) && string.CompareOrdinal(back.Departs, go.Arrives) > 0));
            if (fits && (!found.TryGetValue(t.To, out var best) || fare.Price < best.Price)) found[t.To] = fare;
        }
        // On exact dates we only see one flight a day. When its time does not suit, another flight that day might.
        var flown = trips.Select(t => t.To).ToHashSet();
        return new([.. found.Values], [.. routes.Values.OrderBy(r => r.Least).Select(r => r.To).Where(to => !complete || (flown.Contains(to) && !found.ContainsKey(to)))], complete);

        async Task<DayFare> PriceAsync(WizzFlight f, Airport a, Airport b) => new(f.Departs[..10], f.Departs, Lands(f.Departs, a.TimeZone, f.Minutes, b.TimeZone),
            await wizz.ConvertAsync(f.Amount, f.Currency, q.Currency, ct), "W6", true, f.Currency == q.Currency ? null : f.Currency);
    }

    /// <summary>7-bit mask of allowed weekdays (bit 0 = Sunday .. bit 6 = Saturday). Zero-allocation O(1) checks.</summary>
    static int DayMask(string weekdays)
    {
        if (weekdays == "") return 0x7F;
        var mask = 0;
        foreach (var part in weekdays.Split(',', StringSplitOptions.RemoveEmptyEntries))
            if (Enum.TryParse<DayOfWeek>(part, true, out var d)) mask |= 1 << (int)d;
        return mask;
    }

    static bool OnDay(int mask, DateOnly d) => (mask & (1 << (int)d.DayOfWeek)) != 0;

    /// <summary>The cheapest Wizz Air trip to each of the given places.</summary>
    public async Task<List<Fare>> WizzFaresAsync(string from, string[] places, FareQuery q, string? lang, CancellationToken ct)
    {
        var airports = await AirportsAsync(lang, ct);
        var only = q with { Airlines = "W6" };
        var found = await Task.WhenAll(places.Where(airports.ContainsKey).Select(async place =>
        {
            if (q.Return) return (await PairAsync([(from, place)], airports[place], airports, only, ct, sameHome: true)).FirstOrDefault();
            var best = (await OptionsAsync(from, place, false, q.Start, q.End, q.OutDays, q.Out, only, ct)).MinBy(o => o.Least)?.Fare;
            return best == null ? null : MakeFare(best, null, airports[from], airports[place], airports[from], q.Currency);
        }));
        return [.. found.OfType<Fare>()];
    }

    /// <summary>The cheapest flight that fits the wanted times on each day of a month, optionally after an outbound arrival time.</summary>
    public async Task<List<DayFare>> CalendarAsync(string from, string to, bool back, DateOnly month, string currency, LegTimes times, string airlines, string? after, CancellationToken ct)
    {
        var airports = await AirportsAsync("en", ct);
        if (airlines == "W6" && !Flies("W6", airlines, airports, from, to))
            await wizz.AirportsAsync("en", ct); // fail loudly if Wizz Air itself is unreachable instead of returning an empty list
        var parts = new List<Task<List<DayFare>>>();
        if (Flies("FR", airlines, airports, from, to)) parts.Add(ryanair.CalendarAsync(from, to, month, currency, times, ct, after));
        if (Flies("W6", airlines, airports, from, to)) parts.Add(WizzDaysAsync(from, to, back, month, month.AddMonths(1).AddDays(-1), times, currency, false, ct, after));
        return [.. (await TogetherAsync(parts)).GroupBy(d => d.Date).Select(g => g.MinBy(d => d.Price)!).OrderBy(d => d.Date)];
    }

    /// <summary>Every flight on one day with its price.</summary>
    public async Task<List<Flight>> FlightsAsync(string from, string to, bool back, DateOnly day, string currency, string airlines, CancellationToken ct)
    {
        var airports = await AirportsAsync("en", ct);
        if (airlines == "W6" && !Flies("W6", airlines, airports, from, to))
            await wizz.AirportsAsync("en", ct); // do not hide a Wizz Air outage behind a cached Ryanair-only airport list
        var parts = new List<Task<List<Flight>>>();
        if (Flies("FR", airlines, airports, from, to)) parts.Add(ryanair.FlightsAsync(from, to, day, currency, ct));
        if (Flies("W6", airlines, airports, from, to)) parts.Add(WizzAsync());
        return [.. (await TogetherAsync(parts)).OrderBy(f => f.Departs)];

        async Task<List<Flight>> WizzAsync() => [.. (await WizzFlightsAsync(from, to, back, day, day, currency, false, ct)).SelectMany(x => x)
            .Select(d => new Flight(d.Departs, d.Arrives, "Wizz Air", Minutes(d.Departs, airports[from].TimeZone, d.Arrives, airports[to].TimeZone), d.Price, "W6", d.Exact, d.Charged))];
    }

    static bool Flies(string airline, string wanted, IReadOnlyDictionary<string, Airport> airports, string from, string to) =>
        wanted.Contains(airline) && airports.TryGetValue(from, out var a) && airports.TryGetValue(to, out var b) && a.Airlines.Contains(airline) && b.Airlines.Contains(airline);

    /// <summary>Joins the airlines' answers. If only one of them fails, the other still counts.</summary>
    async Task<List<T>> TogetherAsync<T>(List<Task<List<T>>> parts)
    {
        try { await Task.WhenAll(parts); }
        catch (Exception e) when (parts.Any(p => p.IsCompletedSuccessfully)) { log.LogWarning("One airline is missing: {Message}", e.Message); }
        return [.. parts.Where(p => p.IsCompletedSuccessfully).SelectMany(p => p.Result)];
    }

    /// <summary>All Wizz Air flights day by day, priced in the wanted currency.</summary>
    async Task<List<List<DayFare>>> WizzFlightsAsync(string from, string to, bool back, DateOnly first, DateOnly last, string currency, bool knownOnly, CancellationToken ct)
    {
        string home = back ? to : from, place = back ? from : to;
        var days = await wizz.DaysAsync(home, place, back, first, last, knownOnly, ct);
        if (days.Count == 0) return [];
        var airports = await wizz.AirportsAsync("en", ct);
        var route = (await wizz.RoutesAsync(home, ct))[place];
        var result = new List<List<DayFare>>();
        foreach (var d in days)
        {
            var price = await wizz.ConvertAsync(d.Amount, d.Currency, currency, ct);
            result.Add([.. d.Departs.Select(t => new DayFare(d.Date, t, Lands(t, airports[from].TimeZone, back ? route.MinutesBack : route.MinutesOut, airports[to].TimeZone),
                price, "W6", d.Exact, d.Currency == currency ? null : d.Currency))]);
        }
        return result;
    }

    async Task<List<DayFare>> WizzDaysAsync(string from, string to, bool back, DateOnly first, DateOnly last, LegTimes times, string currency, bool knownOnly, CancellationToken ct, string? after = null) =>
        [.. (await WizzFlightsAsync(from, to, back, first, last, currency, knownOnly, ct))
            .Select(day => day.FirstOrDefault(f => times.Fits(f.Departs, f.Arrives) && (after == null || string.CompareOrdinal(f.Departs, after) > 0)))
            .OfType<DayFare>()];

    /// <summary>
    /// The cheapest trip to one place that a plain return cannot give: it lands at another of the airports or uses both airlines.
    /// Null when a plain return is at least as cheap. Asked for one place at a time, because each answer takes several requests.
    /// </summary>
    public async Task<Fare?> MixedAsync(string[] origins, string place, bool sameHome, FareQuery q, string? lang, CancellationToken ct)
    {
        if (!q.Return || origins.Contains(place)) return null;
        q = q with { KnownOnly = true };
        return await cache.SharedAsync($"mixed:{string.Join(',', origins)}:{place}:{sameHome}:{lang}:{q}", ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            var airports = await AirportsAsync(lang, ct);
            if (!airports.TryGetValue(place, out var there)) throw new BadInput("Nobody flies there.");
            string[] fr = [.. origins.Where(o => Flies("FR", q.Airlines, airports, o, place))], w6 = [.. origins.Where(o => Flies("W6", q.Airlines, airports, o, place))];

            var plain = (await Task.WhenAll(fr.Select(o => ryanair.FaresAsync(o, q, lang, ct)))).SelectMany(f => f).Where(f => f.To == place).Select(f => f.Price)
                .Concat((await Task.WhenAll(w6.Select(o => WizzFaresAsync(o, [place], q, lang, ct)))).SelectMany(f => f).Select(f => f.Price))
                .DefaultIfEmpty(decimal.MaxValue).Min();

            // The cheapest single flights each way, on any suitable day. Together they are the least a trip can cost,
            // so only pairs that beat the plain return need a closer look.
            Dictionary<string, decimal> leave = [], land = [];
            void Note(Dictionary<string, decimal> best, string airport, decimal price) => best[airport] = Math.Min(price, best.GetValueOrDefault(airport, decimal.MaxValue));
            var single = q with { Return = false, Back = LegTimes.Any, BackDays = "" };
            if (fr.Length > 0)
            {
                var own = await ryanair.AirportsAsync(lang, ct);
                var outbound = Task.WhenAll(fr.Select(o => ryanair.ReadFaresAsync(own[o], own, single, q.Out.Departs, Span.Any, place, ct)));
                var homeward = ryanair.ReadFaresAsync(own[place], own, single with { End = q.BackBy, OutDays = q.BackDays }, q.Back.Departs, Span.Any, string.Join(',', fr), ct);
                foreach (var f in (await outbound).SelectMany(f => f)) Note(leave, f.From, f.Price);
                foreach (var f in await homeward) Note(land, f.To, f.Price);
            }
            foreach (var o in w6)
            {
                foreach (var d in await OptionsAsync(o, place, false, q.Start, q.End, q.OutDays, q.Out, q with { Airlines = "W6" }, ct)) Note(leave, o, d.Least!.Value);
                foreach (var d in await OptionsAsync(place, o, true, q.Start, q.BackBy, q.BackDays, q.Back, q with { Airlines = "W6" }, ct)) Note(land, o, d.Least!.Value);
            }
            var promising = (from o in leave
                             from h in land
                             where o.Value + h.Value < plain && (o.Key == h.Key ? fr.Contains(o.Key) && w6.Contains(o.Key) : !sameHome)
                             orderby o.Value + h.Value
                             select (o.Key, h.Key)).Take(3).ToList();
            return (await PairAsync(promising, there, airports, q, ct)).Where(f => f.Price < plain).MinBy(f => f.Price);
        });
    }

    /// <summary>The cheapest trip to one place for every pair of the airports: leave from one, land at any.</summary>
    public async Task<List<Fare>> CombinationsAsync(string[] origins, string place, FareQuery q, string? lang, CancellationToken ct)
    {
        if (!q.Return || origins.Contains(place)) return [];
        return (await cache.SharedAsync($"pairs:{string.Join(',', origins)}:{place}:{lang}:{q}", ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            var airports = await AirportsAsync(lang, ct);
            if (!airports.TryGetValue(place, out var there)) throw new BadInput("Nobody flies there.");
            return await PairAsync([.. from o in origins from h in origins select (o, h)], there, airports, q, ct);
        }))!;
    }

    /// <summary>The cheapest ordinary return to one place with either airline or both.</summary>
    public async Task<Fare?> CheapestAsync(string from, string place, FareQuery q, string? lang, CancellationToken ct)
    {
        if (from == place) return null;
        var airports = await AirportsAsync(lang, ct);
        return (await PairAsync([(from, place)], airports[place], airports, q with { Return = true }, ct, sameHome: true)).FirstOrDefault();
    }

    /// <summary>The cheapest trip for every length of stay from 1 to 14 nights, leaving in the given days.</summary>
    public async Task<List<Fare>> StaysAsync(string from, string place, FareQuery q, string? lang, CancellationToken ct) =>
        [.. (await Task.WhenAll(Enumerable.Range(1, 14).Select(n => CheapestAsync(from, place, q with { NightsMin = n, NightsMax = n, BackBy = q.End.AddDays(14) }, lang, ct)))).OfType<Fare>()];

    /// <summary>Places that all the airports share, with the cheapest days on which everyone can go and everyone can return.</summary>
    public async Task<List<Meeting>> MeetAsync(string[] homes, FareQuery q, string? lang, CancellationToken ct)
    {
        // Each place takes several requests per person, so only the most promising ones are looked at.
        var most = 16 / homes.Length;
        q = q with { Return = true, Out = LegTimes.Any, Back = LegTimes.Any };
        return (await cache.SharedAsync($"meet:{string.Join(',', homes)}:{lang}:{q}", ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            var airports = await AirportsAsync(lang, ct);
            var least = await Task.WhenAll(homes.Select(LeastAsync));
            var places = least.Select(l => (IEnumerable<string>)l.Keys).Aggregate((a, b) => a.Intersect(b)).Except(homes).OrderBy(p => least.Sum(l => l[p])).Take(most);
            var found = await Task.WhenAll(places.Select(async place =>
            {
                var outs = await Task.WhenAll(homes.Select(h => DaysAsync(h, place, false, q.Start, q.End, q.OutDays, q, ct)));
                var backs = await Task.WhenAll(homes.Select(h => DaysAsync(place, h, true, q.Start, q.BackBy, q.BackDays, q, ct)));
                decimal bestSum = decimal.MaxValue;
                int bestOut = 0, bestBack = 0;
                if (backs.Any(b => b.Count == 0)) return null;   // somebody cannot get home from here
                var backMin = backs.Sum(b => b.Values.Min(f => f.Price));
                foreach (var outDay in outs[0].Keys)
                {
                    decimal outSum = 0;
                    var allOut = true;
                    for (var i = 0; i < homes.Length; i++)
                    {
                        if (!outs[i].TryGetValue(outDay, out var of)) { allOut = false; break; }
                        outSum += of.Price;
                    }
                    if (!allOut || outSum + backMin > bestSum) continue;
                    for (var nights = q.NightsMin; nights <= q.NightsMax; nights++)
                    {
                        var backDay = outDay + nights;
                        decimal total = outSum;
                        var ok = true;
                        for (var i = 0; i < homes.Length; i++)
                        {
                            if (!backs[i].TryGetValue(backDay, out var bf) || string.CompareOrdinal(bf.Departs, outs[i][outDay].Arrives) <= 0) { ok = false; break; }
                            total += bf.Price;
                        }
                        if (ok && (total < bestSum || (total == bestSum && outDay < bestOut)))
                        {
                            bestSum = total; bestOut = outDay; bestBack = backDay;
                        }
                    }
                }
                if (bestSum == decimal.MaxValue) return null;
                var trips = new Fare[homes.Length];
                for (var i = 0; i < homes.Length; i++)
                    trips[i] = MakeFare(outs[i][bestOut], backs[i][bestBack], airports[homes[i]], airports[place], airports[homes[i]], q.Currency);
                return new Meeting(trips, bestSum);
            }));
            return found.OfType<Meeting>().OrderBy(m => m.Price).ToList();

            async Task<Dictionary<string, decimal>> LeastAsync(string from)
            {
                var asked = new List<Task<List<Fare>>>();
                if (q.Airlines.Contains("FR") && airports[from].Airlines.Contains("FR")) asked.Add(ryanair.FaresAsync(from, q, lang, ct));
                if (q.Airlines.Contains("W6") && airports[from].Airlines.Contains("W6")) asked.Add(WizzAsync());
                return (await TogetherAsync(asked)).GroupBy(f => f.To).ToDictionary(g => g.Key, g => g.Min(f => f.Price));

                async Task<List<Fare>> WizzAsync() => [.. (await WizzStartAsync(from, q, lang, ct)).Fares];
            }
        }))!;
    }

    /// <summary>The cheapest flight on each day, by day number.</summary>
    async Task<Dictionary<int, DayFare>> DaysAsync(string from, string to, bool back, DateOnly first, DateOnly last, string weekdays, FareQuery q, CancellationToken ct) =>
        (await OptionsAsync(from, to, back, first, last, weekdays, LegTimes.Any, q, ct)).Where(o => o.Fare != null).GroupBy(o => o.Number).ToDictionary(g => g.Key, g => g.MinBy(o => o.Fare!.Price)!.Fare!);

    /// <summary>
    /// The cheapest ways to see two cities in one trip. Ryanair only: it lists all places from an airport in one answer,
    /// while Wizz Air would have to be asked about every pair of cities.
    /// </summary>
    public async Task<List<Tour>> ToursAsync(string home, FareQuery q, string? lang, CancellationToken ct)
    {
        const int starts = 10, most = 8;
        q = q with { Return = false, Out = LegTimes.Any, Back = LegTimes.Any, OutDays = "", BackDays = "", Airlines = "FR" };
        return (await cache.SharedAsync($"tours:{home}:{lang}:{q}", ct, async (entry, ct) =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            var airports = await AirportsAsync(lang, ct);
            var last = q.End.AddDays(2 * q.NightsMax);
            // The way home from the second city costs about as much as the way there, which is known already.
            var leave = (await ryanair.FaresAsync(home, q, lang, ct)).ToDictionary(f => f.To, f => f.Price);
            var hops = await Task.WhenAll(leave.OrderBy(l => l.Value).Take(starts).Select(async l =>
                (First: l.Key, On: await ryanair.FaresAsync(l.Key, q with { End = q.End.AddDays(q.NightsMax) }, lang, ct))));
            var pairs = hops.SelectMany(h => h.On.Where(f => leave.ContainsKey(f.To) && f.To != home).Select(f => (h.First, Second: f.To, Least: leave[h.First] + f.Price + leave[f.To])))
                .GroupBy(x => string.CompareOrdinal(x.First, x.Second) < 0 ? (x.First, x.Second) : (x.Second, x.First)).Select(g => g.MinBy(x => x.Least))
                .OrderBy(x => x.Least).GroupBy(x => x.First).SelectMany(g => g.Take(2)).OrderBy(x => x.Least).Take(most);   // not the same city over and over
            var found = await Task.WhenAll(pairs.Select(async pair =>
            {
                var there = await DaysAsync(home, pair.First, false, q.Start, q.End, "", q, ct);
                var hop = await DaysAsync(pair.First, pair.Second, false, q.Start, last, "", q, ct);
                var back = await DaysAsync(pair.Second, home, true, q.Start, last, "", q, ct);
                if (there.Count == 0 || hop.Count == 0 || back.Count == 0) return null;
                var minHop = hop.Values.Min(f => f.Price);
                var minBack = back.Values.Min(f => f.Price);
                decimal bestSum = decimal.MaxValue;
                int bestStart = 0;
                DayFare[]? best = null;
                foreach (var (dA, a) in there)
                {
                    if (a.Price + minHop + minBack > bestSum) continue;
                    for (var n = q.NightsMin; n <= q.NightsMax; n++)
                    {
                        if (!hop.TryGetValue(dA + n, out var b) || string.CompareOrdinal(b.Departs, a.Arrives) <= 0) continue;
                        if (a.Price + b.Price + minBack > bestSum) continue;
                        for (var m = q.NightsMin; m <= q.NightsMax; m++)
                        {
                            if (!back.TryGetValue(dA + n + m, out var c) || string.CompareOrdinal(c.Departs, b.Arrives) <= 0) continue;
                            var sum = a.Price + b.Price + c.Price;
                            if (sum < bestSum || (sum == bestSum && dA < bestStart))
                            {
                                bestSum = sum; bestStart = dA; best = [a, b, c];
                            }
                        }
                    }
                }
                if (best == null) return null;
                Airport h = airports[home], x = airports[pair.First], y = airports[pair.Second];
                return new Tour([MakeFare(best[0], null, h, x, h, q.Currency), MakeFare(best[1], null, x, y, x, q.Currency), MakeFare(best[2], null, y, h, y, q.Currency)], bestSum);
            }));
            return found.OfType<Tour>().OrderBy(t => t.Price).ToList();
        }))!;
    }

    /// <summary>A flight that may suit. Until <see cref="Fare"/> is known, its price is only the least it can be.</summary>
    class Option(string date, decimal least, DayFare? fare, List<Flight> others)
    {
        public readonly int Number = Day(date).DayNumber;
        public string Date => date;
        public decimal? Least = least;          // null when nothing on this day can be booked
        public DayFare? Fare = fare;
        public List<Flight> Others => others;
    }

    async Task<List<Fare>> PairAsync(List<(string Leave, string Home)> pairs, Airport there, IReadOnlyDictionary<string, Airport> airports, FareQuery q, CancellationToken ct, bool sameHome = false)
    {
        if (sameHome) pairs = [(pairs[0].Leave, pairs[0].Leave)];
        var outs = pairs.Select(p => p.Leave).Distinct().ToDictionary(o => o, o => OptionsAsync(o, there.Code, false, q.Start, q.End, q.OutDays, q.Out, q, ct));
        var backs = pairs.Select(p => p.Home).Distinct().ToDictionary(h => h, h => OptionsAsync(there.Code, h, true, q.Start, q.BackBy, q.BackDays, q.Back, q, ct));
        await Task.WhenAll([.. outs.Values, .. backs.Values]);

        var trips = new List<Fare>();
        foreach (var (leave, home) in pairs)
        {
            var outList = (await outs[leave]).Where(o => o.Least != null).ToList();
            var backByDay = (await backs[home]).Where(b => b.Least != null).GroupBy(b => b.Number).ToDictionary(g => g.Key, g => g.ToList());
            if (outList.Count == 0 || backByDay.Count == 0) continue;
            var minBack = backByDay.Values.SelectMany(x => x).Min(b => b.Least!.Value);
            while (true)
            {
                // Branch-and-bound: stop scanning outbound options once their lower bound beats the current best pair.
                outList.Sort((a, b) => (a.Least ?? decimal.MaxValue).CompareTo(b.Least ?? decimal.MaxValue) is var cmp && cmp != 0 ? cmp : a.Number.CompareTo(b.Number));
                Option? bestOut = null, bestBack = null;
                var bestSum = decimal.MaxValue;
                foreach (var o in outList)
                {
                    if (o.Least == null) continue;
                    var oLeast = o.Least.Value;
                    if (oLeast + minBack > bestSum) break;
                    for (var nights = q.NightsMin; nights <= q.NightsMax; nights++)
                    {
                        if (!backByDay.TryGetValue(o.Number + nights, out var candidates)) continue;
                        foreach (var b in candidates)
                        {
                            if (b.Least == null) continue;
                            if (o.Fare != null && b.Fare != null && string.CompareOrdinal(b.Fare.Departs, o.Fare.Arrives) <= 0) continue;
                            var sum = oLeast + b.Least.Value;
                            if (sum < bestSum || (sum == bestSum && o.Number < (bestOut?.Number ?? int.MaxValue)))
                            {
                                bestSum = sum; bestOut = o; bestBack = b;
                            }
                        }
                    }
                }
                if (bestOut == null || bestBack == null) break;
                // Look up real prices only for days that could be the cheapest. That saves most of the requests.
                if (bestOut.Fare == null) { await SettleAsync(bestOut, leave, there.Code, q.Currency, ct); continue; }
                if (bestBack.Fare == null) { await SettleAsync(bestBack, there.Code, home, q.Currency, ct); continue; }
                trips.Add(MakeFare(bestOut.Fare, bestBack.Fare, airports[leave], there, airports[home], q.Currency));
                break;
            }
        }
        return trips;
    }

    static Fare MakeFare(DayFare go, DayFare? back, Airport from, Airport there, Airport home, string currency)
    {
        static Leg AsLeg(DayFare d, Airport a, Airport b) => new(d.Departs, d.Arrives, Minutes(d.Departs, a.TimeZone, d.Arrives, b.TimeZone), d.Price, "", d.Airline, d.Exact, d.Charged);
        return new Fare(from.Code, there.Code, there.Name, there.Country, there.Lat, there.Lng, (int)Math.Round(Km(from, there)), go.Price + (back?.Price ?? 0), currency,
            AsLeg(go, from, there), back == null ? null : AsLeg(back, there, home), back == null ? null : Day(back.Departs).DayNumber - Day(go.Departs).DayNumber, home.Code);
    }

    async Task<List<Option>> OptionsAsync(string from, string to, bool back, DateOnly first, DateOnly last, string weekdays, LegTimes times, FareQuery q, CancellationToken ct)
    {
        var airports = await AirportsAsync("en", ct);
        var mask = DayMask(weekdays);
        bool Wanted(string date) => OnDay(mask, Day(date));
        var parts = new List<Task<List<Option>>>();
        if (Flies("FR", q.Airlines, airports, from, to)) parts.Add(RyanairAsync());
        if (Flies("W6", q.Airlines, airports, from, to)) parts.Add(WizzAsync());
        return await TogetherAsync(parts);

        async Task<List<Option>> WizzAsync() =>
            [.. (await WizzDaysAsync(from, to, back, first, last, times, q.Currency, q.KnownOnly, ct)).Where(d => Wanted(d.Date)).Select(d => new Option(d.Date, d.Price, d, []))];

        async Task<List<Option>> RyanairAsync()
        {
            var months = new List<DateOnly>();
            for (var m = new DateOnly(first.Year, first.Month, 1); m <= last; m = m.AddMonths(1)) months.Add(m);
            var found = await Task.WhenAll(months.Select(async m =>
            {
                var days = (await ryanair.CalendarAsync(from, to, m, q.Currency, LegTimes.Any, ct)).Where(d => Day(d.Date) >= first && Day(d.Date) <= last && Wanted(d.Date)).ToList();
                Dictionary<string, List<Flight>>? byDate = null;
                if (!days.All(d => times.Fits(d.Departs, d.Arrives)))
                {
                    var timetable = await ryanair.TimetableAsync(from, to, m, ct);
                    byDate = [];
                    foreach (var f in timetable)
                    {
                        if (!times.Fits(f.Departs, f.Arrives)) continue;
                        var key = f.Departs[..10];
                        if (!byDate.TryGetValue(key, out var list)) byDate[key] = list = [];
                        list.Add(f);
                    }
                }
                var options = new List<Option>(days.Count);
                foreach (var d in days)
                {
                    if (times.Fits(d.Departs, d.Arrives)) options.Add(new Option(d.Date, d.Price, d, []));
                    else if (byDate != null && byDate.TryGetValue(d.Date, out var others) && others.Count > 0) options.Add(new Option(d.Date, d.Price, null, others));
                }
                return options;
            }));
            return [.. found.SelectMany(x => x)];
        }
    }

    async Task SettleAsync(Option day, string from, string to, string currency, CancellationToken ct)
    {
        var priced = await Task.WhenAll(day.Others.Select(f => ryanair.PriceAsync(from, to, f, currency, ct)));
        var best = priced.Where(f => f.Price != null).MinBy(f => f.Price);
        day.Least = best?.Price;
        day.Fare = best == null ? null : new DayFare(day.Date, best.Departs, best.Arrives, best.Price!.Value);
    }
}
