using System.Collections;
using Microsoft.Extensions.Caching.Memory;

/// <summary>Remembers answers, and lets everyone who asks the same question at the same time wait for one answer.</summary>
static class Shared
{
    /// <summary>About this many flights or fares are kept, so a small server does not run out of memory.</summary>
    public const long Room = 300_000;

    class Work { public Task Answer = Task.CompletedTask; public readonly CancellationTokenSource Stop = new(); public int Waiting; }
    static readonly Dictionary<(IMemoryCache, string, bool), Work> running = [];

    /// <summary>An airline's answer that outlives its freshness: first shown while it is checked again, later only if the airline does not answer.</summary>
    class Kept<T>(T answer, DateTime fresh, DateTime good) { public readonly T Answer = answer; public readonly DateTime Fresh = fresh, Good = good; public DateTime NextCheck; }
    static readonly TimeSpan Reserve = TimeSpan.FromHours(12);
    const int MostChecks = 12;
    static int checks;

    /// <summary>
    /// Like the one below, for answers of an airline. Once an answer is no longer fresh, everybody still gets it at once for <paramref name="old"/>,
    /// and it is checked again in the background, once for all visitors. If the airline refuses, the last answer serves for some hours more.
    /// </summary>
    public static async Task<T> SharedAsync<T>(this IMemoryCache cache, string key, TimeSpan old, CancellationToken ct, Func<MemoryCacheEntryOptions, CancellationToken, Task<T>> make)
    {
        async Task<Kept<T>> Keep(MemoryCacheEntryOptions options, CancellationToken ct)
        {
            var answer = await make(options, ct);
            var fresh = DateTime.UtcNow + (options.AbsoluteExpirationRelativeToNow ?? TimeSpan.Zero);
            options.AbsoluteExpirationRelativeToNow += old + Reserve;
            options.Size = answer is ICollection many ? many.Count + 1 : 40;
            return new(answer, fresh, fresh + old);
        }
        if (!cache.TryGetValue(key, out Kept<T>? kept)) return (await cache.SharedAsync(key, ct, Keep)).Answer;
        if (DateTime.UtcNow < kept!.Fresh) return kept.Answer;
        if (DateTime.UtcNow < kept.Good)
        {
            CheckAgain(cache, key, kept, Keep);
            return kept.Answer;
        }
        try { return (await cache.SharedAsync(key, ct, Keep, again: true)).Answer; }
        catch (Exception e) when (e is Refused or Busy or HttpRequestException or System.Text.Json.JsonException || (e is TaskCanceledException && !ct.IsCancellationRequested)) { return kept.Answer; }
    }

    static void CheckAgain<T>(IMemoryCache cache, string key, Kept<T> kept, Func<MemoryCacheEntryOptions, CancellationToken, Task<Kept<T>>> make)
    {
        lock (running)
        {
            if (checks >= MostChecks || DateTime.UtcNow < kept.NextCheck) return;
            kept.NextCheck = DateTime.UtcNow.AddMinutes(2);   // after a failure not at once again
            checks++;
        }
        _ = Task.Run(async () =>
        {
            Courier.WorkQuietly();
            try { await cache.SharedAsync(key, CancellationToken.None, make, again: true); }
            catch { /* the old answer stays */ }
            finally { lock (running) checks--; }
        });
    }

    public static async Task<T> SharedAsync<T>(this IMemoryCache cache, string key, CancellationToken ct, Func<MemoryCacheEntryOptions, CancellationToken, Task<T>> make, bool again = false)
    {
        Work? work;
        // Someone who clicks must not wait behind background work, but background work may join them.
        var id = (cache, key, Courier.IsQuiet);
        lock (running)
        {
            if (!again && cache.TryGetValue(key, out T? known)) return known!;
            if (Courier.IsQuiet && running.ContainsKey((cache, key, false))) id = (cache, key, false);
            if (!running.TryGetValue(id, out work))
            {
                running[id] = work = new Work();
                var stop = work.Stop.Token;
                work.Answer = Task.Run(async () =>
                {
                    var options = new MemoryCacheEntryOptions();
                    var answer = await make(options, stop);
                    options.Size ??= answer is ICollection many ? many.Count + 1 : 40;
                    return cache.Set(key, answer, options);
                });
            }
            work.Waiting++;
        }
        try { return await ((Task<T>)work.Answer).WaitAsync(ct); }
        finally
        {
            lock (running)
            {
                // Finished, or everyone has left: then the airline need not be asked any more.
                if (--work.Waiting == 0 || work.Answer.IsCompleted)
                {
                    if (running.GetValueOrDefault(id) == work) running.Remove(id);
                    if (work.Waiting == 0) work.Stop.Cancel();
                }
            }
        }
    }
}
