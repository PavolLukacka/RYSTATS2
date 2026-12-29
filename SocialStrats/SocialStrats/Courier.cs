using System.Net;
using System.Text.Json;
using System.Threading.RateLimiting;

/// <summary>An airline told us to stop asking for now.</summary>
class Refused(string who) : Exception($"{who} refuses requests for now.");

/// <summary>So many visitors are waiting that this one would wait too long.</summary>
class Busy(string who) : Exception($"Too many requests to {who} are waiting.");

/// <summary>
/// Fetches JSON from one airline at a polite pace. Airlines block whoever asks too fast, so all visitors together
/// get a short burst, then a steady pace, and after a refusal nothing is sent for a while.
/// </summary>
class Courier(IHttpClientFactory http, string airline, int burst, double perSecond, TimeSpan rest, bool busyMeansStop)
{
    public const string HttpName = "airline";

    readonly SemaphoreSlim gate = new(6);
    readonly TokenBucketRateLimiter pace = Bucket(burst, perSecond);
    // Background work gets a part of that pace, so someone who clicks never waits behind it.
    readonly TokenBucketRateLimiter slowPace = Bucket(burst * 2 / 3, perSecond * 0.75);
    static TokenBucketRateLimiter Bucket(int burst, double perSecond) =>
        new(new() { TokenLimit = burst, TokensPerPeriod = 1, ReplenishmentPeriod = TimeSpan.FromSeconds(1 / perSecond), QueueLimit = Math.Max(20, (int)(perSecond * 60)) });   // nobody waits much over a minute
    DateTime restUntil = DateTime.MinValue;

    static readonly AsyncLocal<bool> Quiet = new();
    /// <summary>Marks everything the current request asks for as background work.</summary>
    public static void WorkQuietly() => Quiet.Value = true;
    public static bool IsQuiet => Quiet.Value;

    public async Task<JsonDocument> AskAsync(string url, CancellationToken ct, object? body = null)
    {
        for (var tries = 1; ; tries++)
        {
            // Nobody waits for background work, so it can sit out a short rest.
            if (Quiet.Value && rest <= TimeSpan.FromMinutes(1) && restUntil - DateTime.UtcNow is var left && left > TimeSpan.Zero) await Task.Delay(left, ct);
            try { return await SendAsync(url, ct, body); }
            catch (Refused) when (Quiet.Value && rest <= TimeSpan.FromMinutes(1) && tries < 4) { }
        }
    }

    async Task<JsonDocument> SendAsync(string url, CancellationToken ct, object? body)
    {
        if (DateTime.UtcNow < restUntil) throw new Refused(airline);
        if (Quiet.Value)
        {
            using var turn = await slowPace.AcquireAsync(1, ct);
            if (!turn.IsAcquired) throw new Busy(airline);
        }
        using var lease = await pace.AcquireAsync(1, ct);
        if (!lease.IsAcquired) throw new Busy(airline);
        await gate.WaitAsync(ct);
        try
        {
            if (DateTime.UtcNow < restUntil) throw new Refused(airline);
            using var client = http.CreateClient(HttpName);
            for (var attempt = 1; ; attempt++)
            {
                using var response = body == null ? await client.GetAsync(url, ct) : await client.PostAsJsonAsync(url, body, ct);
                if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests || (busyMeansStop && response.StatusCode == HttpStatusCode.ServiceUnavailable))
                {
                    restUntil = DateTime.UtcNow + rest;
                    throw new Refused(airline);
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
