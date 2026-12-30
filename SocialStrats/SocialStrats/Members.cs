using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

/// <summary>
/// Who may use everything. Anyone can search, but the costly answers need a sign-in, which keeps bots from using them up.
/// Google proves who somebody is, or our own accounts do (web/accounts.js, on socialstrats.com). There is no list of users here: the visitor carries a signed pass. Without GOOGLE_ID nothing is locked, as in the desktop app.
/// </summary>
class Members(IConfiguration settings, IHttpClientFactory http)
{
    const string Name = "SocialStrats";
    static readonly TimeSpan PassLife = TimeSpan.FromDays(30);

    readonly string googleId = settings["GOOGLE_ID"] ?? "";
    readonly string keysAt = settings["GOOGLE_KEYS"] ?? "https://www.googleapis.com/oauth2/v3/certs";
    // Our own accounts sign their proofs too, and this is where their public key is.
    readonly string accounts = settings["ACCOUNTS_SITE"] ?? "https://socialstrats.com", accountKeysAt = settings["ACCOUNTS_KEYS"] ?? "https://socialstrats.com/api/account/keys";
    // Without a SESSION_KEY everyone has to sign in again after a restart.
    readonly SymmetricSecurityKey ours = new(settings["SESSION_KEY"] is { Length: >= 32 } s ? SHA256.HashData(Encoding.UTF8.GetBytes(s)) : RandomNumberGenerator.GetBytes(32));
    readonly JsonWebTokenHandler tokens = new() { MapInboundClaims = false };
    readonly SemaphoreSlim fetching = new(1);
    // People who have Premium for free, by e-mail. The pass carries only a code made from the address, and only for people on this list.
    readonly HashSet<string> free = [];
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> gifted = new();
    // One code for the people at Google Play who check the app, because they cannot use anyone's Google account. Empty means off.
    readonly string review = settings["REVIEW_CODE"] is { Length: >= 20 } r ? r : "";
    readonly Dictionary<string, (IList<SecurityKey> Keys, DateTime Fetched)> known = [];

    public bool Required => googleId != "";

    /// <summary>True for a signed-in person on the free list. Taking someone off the list works at once.</summary>
    public bool Gifted(string member) => gifted.ContainsKey(member);
    string Code(string what) => Convert.ToHexString(HMACSHA256.HashData(ours.Key, Encoding.UTF8.GetBytes(what)))[..24];
    HashSet<string> Free()
    {
        lock (free)
        {
            if (free.Count == 0) foreach (var mail in (settings["FREE_PREMIUM"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) free.Add(Code("mail:" + mail.ToLowerInvariant()));
            return free;
        }
    }

    /// <summary>A short code for the person who sent this request, or null for a guest.</summary>
    public async Task<string?> WhoAsync(HttpRequest request)
    {
        if (!Required || request.Headers.Authorization.ToString() is not { Length: > 7 } header || !header.StartsWith("Bearer ")) return null;
        var found = await tokens.ValidateTokenAsync(header[7..], new()
        {
            ValidIssuer = Name, ValidAudience = Name, IssuerSigningKey = ours, ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
        });
        if (!found.IsValid || found.ClaimsIdentity.FindFirst("sub")?.Value is not { } member) return null;
        if (found.ClaimsIdentity.FindFirst("review")?.Value is { } reviewer)
        {
            // Changing or removing the code ends the passes made with it.
            if (review == "" || reviewer != Code("review:" + review)) return null;
            gifted[member] = true;
        }
        if (found.ClaimsIdentity.FindFirst("free")?.Value is { } code && Free().Contains(code)) gifted[member] = true;
        return member;
    }

    /// <summary>Swaps a proof of who someone is, from Google or from our own accounts, for a pass of our own. Null when the proof is not good.</summary>
    public async Task<object?> SignInAsync(string? proof, CancellationToken ct)
    {
        if (!Required || proof is not { Length: > 0 and < 5000 }) return null;
        // Who signed it only chooses the rules. Each side has its own keys, algorithm and audience, so neither can pass for the other.
        var ownAccount = tokens.CanReadToken(proof) && IssuerOf(proof) == accounts;
        var keysFrom = ownAccount ? accountKeysAt : keysAt;
        var rules = ownAccount
            ? new TokenValidationParameters { ValidIssuer = accounts, ValidAudience = "socialstrats-api", ValidAlgorithms = [SecurityAlgorithms.EcdsaSha256], ClockSkew = TimeSpan.FromMinutes(1) }
            : new TokenValidationParameters { ValidIssuers = ["https://accounts.google.com", "accounts.google.com"], ValidAudience = googleId, ValidAlgorithms = [SecurityAlgorithms.RsaSha256] };
        rules.IssuerSigningKeys = await KeysAsync(keysFrom, TimeSpan.FromHours(6), ct);
        var found = await tokens.ValidateTokenAsync(proof, rules);
        if (found.Exception is SecurityTokenSignatureKeyNotFoundException)   // keys change now and then
        {
            rules.IssuerSigningKeys = await KeysAsync(keysFrom, TimeSpan.FromMinutes(1), ct);
            found = await tokens.ValidateTokenAsync(proof, rules);
        }
        if (!found.IsValid || found.ClaimsIdentity.FindFirst("sub")?.Value is not { Length: > 0 } person) return null;

        // The pass holds a code made from the account number, not the number, name or e-mail.
        var claims = new List<Claim> { new("sub", Code(ownAccount ? "account:" + person : person)) };
        if (!ownAccount && found.ClaimsIdentity.FindFirst("email_verified")?.Value is "true" or "True" && found.ClaimsIdentity.FindFirst("email")?.Value is { Length: > 0 } mail
            && Code("mail:" + mail.ToLowerInvariant()) is var gift && Free().Contains(gift)) claims.Add(new("free", gift));
        return Pass(claims, found.ClaimsIdentity.FindFirst("name")?.Value);
    }

    /// <summary>A pass with Premium for the store's reviewers. Null when the code is wrong or this is switched off.</summary>
    public object? ReviewIn(string code)
    {
        if (!Required || review == "" || code.Length > 200) return null;
        var key = Code("review:" + review);
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(key), Encoding.ASCII.GetBytes(Code("review:" + code.Trim())))) return null;
        return Pass([new("sub", Code("reviewer")), new("review", key)], "Reviewer");
    }

    object Pass(List<Claim> claims, string? name)
    {
        var until = DateTime.UtcNow + PassLife;
        var pass = tokens.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Name, Audience = Name, Expires = until, Subject = new ClaimsIdentity(claims),
            SigningCredentials = new(ours, SecurityAlgorithms.HmacSha256),
        });
        return new { token = pass, until = new DateTimeOffset(until).ToUnixTimeMilliseconds(), name };
    }

    string? IssuerOf(string proof) { try { return tokens.ReadJsonWebToken(proof).Issuer; } catch (ArgumentException) { return null; } }

    async Task<IList<SecurityKey>> KeysAsync(string from, TimeSpan age, CancellationToken ct)
    {
        await fetching.WaitAsync(ct);
        try
        {
            if (!known.TryGetValue(from, out var had) || had.Keys.Count == 0 || DateTime.UtcNow - had.Fetched > age)
                known[from] = had = (new JsonWebKeySet(await http.CreateClient(Courier.HttpName).GetStringAsync(from, ct)).GetSigningKeys(), DateTime.UtcNow);
            return had.Keys;
        }
        finally { fetching.Release(); }
    }

    /// <summary>One home or phone. An IPv6 connection has countless addresses, so its first half stands for all of them.</summary>
    public static string Connection(IPAddress? ip)
    {
        if (ip is null) return "unknown";
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        return ip.AddressFamily == AddressFamily.InterNetworkV6 ? Convert.ToHexString(ip.GetAddressBytes(), 0, 8) : ip.ToString();
    }
}

record Proof(string? Credential, string? Code = null);
