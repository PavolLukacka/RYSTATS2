using System.Collections;
using Microsoft.Extensions.Caching.Memory;

/// <summary>Remembers answers, and lets everyone who asks the same question at the same time wait for one answer.</summary>
static class Shared
{
    /// <summary>About this many flights or fares are kept, so a small server does not run out of memory.</summary>
    public const long Room = 300_000;

    class Work { public Task Answer = Task.CompletedTask; public readonly CancellationTokenSource Stop = new(); public int Waiting; }
    static readonly Dictionary<(IMemoryCache, string, bool), Work> running = [];

    public static async Task<T> SharedAsync<T>(this IMemoryCache cache, string key, CancellationToken ct, Func<MemoryCacheEntryOptions, CancellationToken, Task<T>> make)
    {
        Work? work;
        // Someone who clicks must not wait behind background work, but background work may join them.
        var id = (cache, key, Courier.IsQuiet);
        lock (running)
        {
            if (cache.TryGetValue(key, out T? known)) return known!;
            if (Courier.IsQuiet && running.ContainsKey((cache, key, false))) id = (cache, key, false);
            if (!running.TryGetValue(id, out work))
            {
                running[id] = work = new Work();
                var stop = work.Stop.Token;
                work.Answer = Task.Run(async () =>
                {
                    var options = new MemoryCacheEntryOptions();
                    var answer = await make(options, stop);
                    options.Size = answer is ICollection many ? many.Count + 1 : 40;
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
