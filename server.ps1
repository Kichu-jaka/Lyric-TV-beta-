param(
    [int]$Port = 41937,
    [switch]$NoBrowser,
    [switch]$Fullscreen
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebDir = Join-Path $RootDir "web"
$CacheDir = Join-Path $RootDir "cache"
if (!(Test-Path $CacheDir)) { New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null }

# Enable TLS 1.2 for LRCLIB HTTPS requests
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls

# Load WinRT helper
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt {
    param($WinRtTask, [Type]$ResultType)
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null

# Compile in-memory C# engine (WASAPI Loopback FFT + Multi-threaded HTTP server + LRCLIB client)
$csharpCode = @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace LyricTV
{
    // --- CoreAudio / WASAPI COM Interop ---
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    public class MMDeviceEnumerator {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDevice
    {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioMeterInformation
    {
        int GetPeakValue(out float pfPeak);
    }

    [Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioClient
    {
        int Initialize(int shareMode, int streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, ref Guid audioSessionGuid);
        int GetBufferSize(out uint pNumBufferFrames);
        int GetStreamLatency(out long phnsLatency);
        int GetCurrentPadding(out uint pNumPaddingFrames);
        int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        int GetMixFormat(out IntPtr ppDeviceFormat);
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        int Start();
        int Stop();
        int Reset();
        int SetEventHandle(IntPtr eventHandle);
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioCaptureClient
    {
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out int pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        int ReleaseBuffer(uint numFramesRead);
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    public class AudioSpectrumEngine
    {
        private const int FFT_SIZE = 512;
        private const int BANDS = 24;
        private readonly float[] _ring = new float[FFT_SIZE];
        private int _ringPos = 0;
        private readonly float[] _bands = new float[BANDS];
        private readonly float[] _smoothBands = new float[BANDS];
        private float _peak = 0f;
        private readonly object _lock = new object();
        private volatile bool _running = true;
        private Thread _thread;

        public void Start()
        {
            _thread = new Thread(CaptureLoop) { IsBackground = true };
            _thread.SetApartmentState(ApartmentState.MTA);
            _thread.Start();
        }

        public void Stop()
        {
            _running = false;
        }

        public void GetSnapshot(out float peak, float[] outBands)
        {
            lock (_lock)
            {
                peak = _peak;
                Array.Copy(_smoothBands, outBands, BANDS);
            }
        }

        private void CaptureLoop()
        {
            var fftReal = new double[FFT_SIZE];
            var fftImag = new double[FFT_SIZE];
            var window = new double[FFT_SIZE];
            for (int i = 0; i < FFT_SIZE; i++)
                window[i] = 0.5 * (1.0 - Math.Cos(2.0 * Math.PI * i / (FFT_SIZE - 1)));

            while (_running)
            {
                IntPtr pFormat = IntPtr.Zero;
                IAudioClient client = null;
                IAudioCaptureClient capture = null;
                IAudioMeterInformation meter = null;

                try
                {
                    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                    IMMDevice device;
                    int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out device); // eRender, eMultimedia
                    if (hr != 0 || device == null) { Thread.Sleep(500); continue; }

                    var iidMeter = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");
                    object meterObj;
                    if (device.Activate(ref iidMeter, 23, IntPtr.Zero, out meterObj) == 0)
                        meter = meterObj as IAudioMeterInformation;

                    var iidClient = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
                    object clientObj;
                    hr = device.Activate(ref iidClient, 23, IntPtr.Zero, out clientObj);
                    if (hr == 0 && clientObj != null)
                    {
                        client = (IAudioClient)clientObj;
                        if (client.GetMixFormat(out pFormat) == 0 && pFormat != IntPtr.Zero)
                        {
                            var fmt = (WAVEFORMATEX)Marshal.PtrToStructure(pFormat, typeof(WAVEFORMATEX));
                            Guid session = Guid.Empty;
                            // AUDCLNT_SHAREMODE_SHARED = 0, AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000
                            hr = client.Initialize(0, 0x00020000, 1000000, 0, pFormat, ref session);
                            if (hr == 0)
                            {
                                var iidCapture = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
                                object capObj;
                                if (client.GetService(ref iidCapture, out capObj) == 0)
                                {
                                    capture = (IAudioCaptureClient)capObj;
                                    client.Start();
                                    ProcessStream(capture, meter, fmt, window, fftReal, fftImag);
                                }
                            }
                        }
                    }

                    // Fallback meter-only loop if loopback capture wasn't available
                    if (capture == null && meter != null)
                    {
                        for (int k = 0; k < 50 && _running; k++)
                        {
                            float p = 0;
                            meter.GetPeakValue(out p);
                            lock (_lock)
                            {
                                _peak = p;
                                for (int b = 0; b < BANDS; b++)
                                {
                                    float target = p * (float)(0.5 + 0.5 * Math.Sin(Environment.TickCount * 0.008 + b * 0.6));
                                    _smoothBands[b] = _smoothBands[b] * 0.65f + Math.Min(1f, target * 1.4f) * 0.35f;
                                }
                            }
                            Thread.Sleep(25);
                        }
                    }
                    else
                    {
                        Thread.Sleep(400);
                    }
                }
                catch
                {
                    Thread.Sleep(500);
                }
                finally
                {
                    try { if (client != null) client.Stop(); } catch {}
                    if (pFormat != IntPtr.Zero) Marshal.FreeCoTaskMem(pFormat);
                }
            }
        }

        private void ProcessStream(IAudioCaptureClient capture, IAudioMeterInformation meter, WAVEFORMATEX fmt, double[] window, double[] fftReal, double[] fftImag)
        {
            int channels = Math.Max(1, (int)fmt.nChannels);
            int bits = fmt.wBitsPerSample;
            bool isFloat = (fmt.wFormatTag == 3) || (fmt.wFormatTag == 0xFFFE && bits == 32);
            int silentTicks = 0;

            while (_running)
            {
                uint packetLen = 0;
                int hr = capture.GetNextPacketSize(out packetLen);
                if (hr != 0) break;

                bool gotData = false;
                while (packetLen > 0 && _running)
                {
                    IntPtr dataPtr;
                    uint frames;
                    int flags;
                    ulong devPos, qpcPos;
                    hr = capture.GetBuffer(out dataPtr, out frames, out flags, out devPos, out qpcPos);
                    if (hr != 0) break;

                    bool silent = (flags & 0x2) != 0;
                    if (!silent && frames > 0 && dataPtr != IntPtr.Zero)
                    {
                        gotData = true;
                        int step = Math.Max(1, (int)(frames / 64));
                        if (isFloat)
                        {
                            int totalFloats = (int)frames * channels;
                            float[] buf = new float[totalFloats];
                            Marshal.Copy(dataPtr, buf, 0, totalFloats);
                            for (int f = 0; f < frames; f += step)
                            {
                                float mono = 0;
                                int baseIdx = f * channels;
                                for (int c = 0; c < channels; c++) mono += buf[baseIdx + c];
                                mono /= channels;
                                _ring[_ringPos] = mono;
                                _ringPos = (_ringPos + 1) % FFT_SIZE;
                            }
                        }
                        else if (bits == 16)
                        {
                            int totalShorts = (int)frames * channels;
                            short[] buf = new short[totalShorts];
                            Marshal.Copy(dataPtr, buf, 0, totalShorts);
                            for (int f = 0; f < frames; f += step)
                            {
                                float mono = 0;
                                int baseIdx = f * channels;
                                for (int c = 0; c < channels; c++) mono += buf[baseIdx + c] / 32768f;
                                mono /= channels;
                                _ring[_ringPos] = mono;
                                _ringPos = (_ringPos + 1) % FFT_SIZE;
                            }
                        }
                    }

                    capture.ReleaseBuffer(frames);
                    if (capture.GetNextPacketSize(out packetLen) != 0) break;
                }

                float meterPeak = 0;
                if (meter != null) try { meter.GetPeakValue(out meterPeak); } catch {}

                if (gotData)
                {
                    silentTicks = 0;
                    ComputeBands(window, fftReal, fftImag, meterPeak);
                }
                else
                {
                    silentTicks++;
                    lock (_lock)
                    {
                        _peak = meterPeak;
                        for (int b = 0; b < BANDS; b++)
                        {
                            _smoothBands[b] *= 0.78f;
                            if (_smoothBands[b] < 0.005f) _smoothBands[b] = 0f;
                        }
                    }
                    if (silentTicks > 200) break; // Re-acquire endpoint periodically
                }

                Thread.Sleep(20);
            }
        }

        private void ComputeBands(double[] window, double[] real, double[] imag, float meterPeak)
        {
            int pos = _ringPos;
            for (int i = 0; i < FFT_SIZE; i++)
            {
                real[i] = _ring[(pos + i) % FFT_SIZE] * window[i];
                imag[i] = 0.0;
            }

            // In-place Cooley-Tukey Radix-2 FFT
            int n = FFT_SIZE;
            for (int i = 1, j = 0; i < n; i++)
            {
                int bit = n >> 1;
                for (; (j & bit) != 0; bit >>= 1) j ^= bit;
                j ^= bit;
                if (i < j)
                {
                    double tr = real[i]; real[i] = real[j]; real[j] = tr;
                    double ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
                }
            }

            for (int len = 2; len <= n; len <<= 1)
            {
                double ang = -2.0 * Math.PI / len;
                double wlenR = Math.Cos(ang), wlenI = Math.Sin(ang);
                for (int i = 0; i < n; i += len)
                {
                    double wR = 1.0, wI = 0.0;
                    for (int j = 0; j < len / 2; j++)
                    {
                        double uR = real[i + j], uI = imag[i + j];
                        double vR = real[i + j + len / 2] * wR - imag[i + j + len / 2] * wI;
                        double vI = real[i + j + len / 2] * wI + imag[i + j + len / 2] * wR;
                        real[i + j] = uR + vR;
                        imag[i + j] = uI + vI;
                        real[i + j + len / 2] = uR - vR;
                        imag[i + j + len / 2] = uI - vI;
                        double nextR = wR * wlenR - wI * wlenI;
                        wI = wR * wlenI + wI * wlenR;
                        wR = nextR;
                    }
                }
            }

            // Group 256 FFT bins into 24 logarithmic bands
            int half = n / 2;
            for (int b = 0; b < BANDS; b++)
            {
                double t0 = (double)b / BANDS;
                double t1 = (double)(b + 1) / BANDS;
                int binStart = Math.Max(1, (int)Math.Floor(Math.Pow(half, t0)));
                int binEnd = Math.Max(binStart + 1, Math.Min(half - 1, (int)Math.Ceiling(Math.Pow(half, t1))));
                double sum = 0;
                for (int k = binStart; k < binEnd; k++)
                {
                    double mag = Math.Sqrt(real[k] * real[k] + imag[k] * imag[k]) / (n * 0.25);
                    sum += mag;
                }
                double avg = sum / Math.Max(1, binEnd - binStart);
                // Perceptual compression + mild high-freq boost
                double boosted = Math.Pow(avg * (1.0 + b * 0.07), 0.62);
                _bands[b] = (float)Math.Min(1.0, Math.Max(0.0, boosted));
            }

            lock (_lock)
            {
                _peak = meterPeak;
                for (int b = 0; b < BANDS; b++)
                {
                    float target = _bands[b];
                    if (target > _smoothBands[b])
                        _smoothBands[b] = _smoothBands[b] * 0.35f + target * 0.65f;
                    else
                        _smoothBands[b] = _smoothBands[b] * 0.72f + target * 0.28f;
                }
            }
        }
    }

    // --- Official Spotify Web API (OAuth 2.0 PKCE + Playback/Track/Artwork Sync) ---
    public class SpotifyApiBridge
    {
        private readonly string _authFile;
        private readonly string _redirectUri;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        private readonly object _lock = new object();

        public string ClientId = "";
        private string _accessToken = "";
        private string _refreshToken = "";
        private long _expiresAtUtcMs = 0;
        private string _pendingVerifier = "";
        private string _pendingState = "";
        public string LastError = "";

        // Live Spotify playback state
        public bool Active = false;
        public bool IsPlaying = false;
        public string SpotifyId = "";
        public string Title = "";
        public string Artist = "";
        public string Album = "";
        public double ProgressMs = 0;
        public double DurationMs = 0;
        public long CapturedUtcTicks = 0;
        public byte[] ArtBytes = null;
        public string ArtMime = "image/jpeg";
        private string _artTrackId = "";

        private volatile bool _running = true;
        private Thread _thread;

        public SpotifyApiBridge(string cacheDir, int port)
        {
            _authFile = Path.Combine(cacheDir, "spotify_auth.json");
            _redirectUri = "http://127.0.0.1:" + port + "/api/spotify/callback";
            LoadAuth();
        }

        public void Start()
        {
            _thread = new Thread(PollLoop) { IsBackground = true };
            _thread.Start();
        }

        public void Stop() { _running = false; }

        public bool IsConnected
        {
            get { lock (_lock) { return !string.IsNullOrEmpty(_refreshToken) || !string.IsNullOrEmpty(_accessToken); } }
        }

        private void LoadAuth()
        {
            if (!File.Exists(_authFile)) return;
            try
            {
                var d = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(_authFile, Encoding.UTF8));
                if (d == null) return;
                lock (_lock)
                {
                    if (d.ContainsKey("clientId") && d["clientId"] != null) ClientId = d["clientId"].ToString();
                    if (d.ContainsKey("accessToken") && d["accessToken"] != null) _accessToken = d["accessToken"].ToString();
                    if (d.ContainsKey("refreshToken") && d["refreshToken"] != null) _refreshToken = d["refreshToken"].ToString();
                    if (d.ContainsKey("expiresAtUtcMs") && d["expiresAtUtcMs"] != null) _expiresAtUtcMs = Convert.ToInt64(d["expiresAtUtcMs"]);
                }
            }
            catch {}
        }

        private void SaveAuth()
        {
            try
            {
                Dictionary<string, object> obj;
                lock (_lock)
                {
                    obj = new Dictionary<string, object>
                    {
                        { "clientId", ClientId },
                        { "accessToken", _accessToken },
                        { "refreshToken", _refreshToken },
                        { "expiresAtUtcMs", _expiresAtUtcMs }
                    };
                }
                File.WriteAllText(_authFile, _json.Serialize(obj), Encoding.UTF8);
            }
            catch {}
        }

        public void Disconnect()
        {
            lock (_lock)
            {
                _accessToken = "";
                _refreshToken = "";
                _expiresAtUtcMs = 0;
                Active = false;
                IsPlaying = false;
                SpotifyId = "";
                ArtBytes = null;
                LastError = "";
            }
            try { if (File.Exists(_authFile)) File.Delete(_authFile); } catch {}
        }

        private static string Base64Url(byte[] bytes)
        {
            return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        public string BuildLoginUrl(string clientId)
        {
            if (string.IsNullOrWhiteSpace(clientId)) throw new ArgumentException("Missing Spotify Client ID");
            var rngBytes = new byte[48];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(rngBytes);
            string verifier = Base64Url(rngBytes);
            string state = verifier.Substring(0, 16);
            string challenge;
            using (var sha = SHA256.Create())
                challenge = Base64Url(sha.ComputeHash(Encoding.ASCII.GetBytes(verifier)));

            lock (_lock)
            {
                ClientId = clientId.Trim();
                _pendingVerifier = verifier;
                _pendingState = state;
                LastError = "";
            }
            SaveAuth();

            string scope = "user-read-currently-playing user-read-playback-state user-modify-playback-state";
            return "https://accounts.spotify.com/authorize?response_type=code"
                + "&client_id=" + Uri.EscapeDataString(ClientId)
                + "&scope=" + Uri.EscapeDataString(scope)
                + "&redirect_uri=" + Uri.EscapeDataString(_redirectUri)
                + "&state=" + Uri.EscapeDataString(state)
                + "&code_challenge_method=S256"
                + "&code_challenge=" + Uri.EscapeDataString(challenge);
        }

        public bool HandleCallback(string code, string state, out string errMsg)
        {
            errMsg = "";
            string verifier, cid;
            lock (_lock)
            {
                if (string.IsNullOrEmpty(_pendingState) || state != _pendingState)
                {
                    errMsg = "Invalid OAuth state. Please try connecting again.";
                    return false;
                }
                verifier = _pendingVerifier;
                cid = ClientId;
                _pendingState = "";
                _pendingVerifier = "";
            }

            try
            {
                string form = "grant_type=authorization_code"
                    + "&code=" + Uri.EscapeDataString(code)
                    + "&redirect_uri=" + Uri.EscapeDataString(_redirectUri)
                    + "&client_id=" + Uri.EscapeDataString(cid)
                    + "&code_verifier=" + Uri.EscapeDataString(verifier);
                string body = HttpPostForm("https://accounts.spotify.com/api/token", form);
                var d = _json.Deserialize<Dictionary<string, object>>(body);
                ApplyTokenResponse(d);
                return true;
            }
            catch (Exception ex)
            {
                errMsg = ex.Message;
                lock (_lock) { LastError = errMsg; }
                return false;
            }
        }

        private void ApplyTokenResponse(Dictionary<string, object> d)
        {
            if (d == null || !d.ContainsKey("access_token")) return;
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            int expSec = d.ContainsKey("expires_in") ? Convert.ToInt32(d["expires_in"]) : 3600;
            lock (_lock)
            {
                _accessToken = Convert.ToString(d["access_token"]);
                if (d.ContainsKey("refresh_token") && d["refresh_token"] != null)
                    _refreshToken = Convert.ToString(d["refresh_token"]);
                _expiresAtUtcMs = nowMs + (expSec - 60) * 1000L;
                LastError = "";
            }
            SaveAuth();
        }

        private string EnsureAccessToken()
        {
            string tok, refTok, cid;
            long exp;
            lock (_lock)
            {
                tok = _accessToken;
                refTok = _refreshToken;
                cid = ClientId;
                exp = _expiresAtUtcMs;
            }
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (!string.IsNullOrEmpty(tok) && nowMs < exp) return tok;
            if (string.IsNullOrEmpty(refTok) || string.IsNullOrEmpty(cid)) return "";

            try
            {
                string form = "grant_type=refresh_token"
                    + "&refresh_token=" + Uri.EscapeDataString(refTok)
                    + "&client_id=" + Uri.EscapeDataString(cid);
                string body = HttpPostForm("https://accounts.spotify.com/api/token", form);
                var d = _json.Deserialize<Dictionary<string, object>>(body);
                ApplyTokenResponse(d);
                lock (_lock) { return _accessToken; }
            }
            catch (Exception ex)
            {
                lock (_lock) { LastError = "Token refresh failed: " + ex.Message; }
                return "";
            }
        }

        private string HttpPostForm(string url, string formBody)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST";
            req.ContentType = "application/x-www-form-urlencoded";
            req.Timeout = 7000;
            byte[] data = Encoding.UTF8.GetBytes(formBody);
            req.ContentLength = data.Length;
            using (var st = req.GetRequestStream()) st.Write(data, 0, data.Length);
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                return sr.ReadToEnd();
        }

        private string SpotifyApiRequest(string method, string url)
        {
            string tok = EnsureAccessToken();
            if (string.IsNullOrEmpty(tok)) return null;
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method;
            req.Headers.Add("Authorization", "Bearer " + tok);
            req.Timeout = 5000;
            if (method == "PUT" || method == "POST") req.ContentLength = 0;
            using (var resp = (HttpWebResponse)req.GetResponse())
            {
                if (resp.StatusCode == HttpStatusCode.NoContent) return "";
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return sr.ReadToEnd();
            }
        }

        public bool SendControl(string action, bool currentlyPlaying, long positionMs)
        {
            try
            {
                if (action == "toggle")
                {
                    SpotifyApiRequest("PUT", currentlyPlaying
                        ? "https://api.spotify.com/v1/me/player/pause"
                        : "https://api.spotify.com/v1/me/player/play");
                    return true;
                }
                if (action == "next")
                {
                    SpotifyApiRequest("POST", "https://api.spotify.com/v1/me/player/next");
                    return true;
                }
                if (action == "prev")
                {
                    SpotifyApiRequest("POST", "https://api.spotify.com/v1/me/player/previous");
                    return true;
                }
                if (action == "seek")
                {
                    long clamped = Math.Max(0L, positionMs);
                    SpotifyApiRequest("PUT", "https://api.spotify.com/v1/me/player/seek?position_ms=" + clamped);
                    lock (_lock)
                    {
                        ProgressMs = clamped;
                        CapturedUtcTicks = DateTime.UtcNow.Ticks;
                    }
                    return true;
                }
            }
            catch {}
            return false;
        }

        public Dictionary<string, object> GetTrackMetaById(string trackId)
        {
            if (string.IsNullOrWhiteSpace(trackId) || !IsConnected) return null;
            try
            {
                string json = SpotifyApiRequest("GET", "https://api.spotify.com/v1/tracks/" + Uri.EscapeDataString(trackId));
                if (string.IsNullOrEmpty(json)) return null;
                var item = _json.Deserialize<Dictionary<string, object>>(json);
                if (item == null || !item.ContainsKey("name")) return null;

                string title = Convert.ToString(item["name"] ?? "");
                string artist = "";
                if (item.ContainsKey("artists") && item["artists"] is System.Collections.ArrayList)
                {
                    var names = new List<string>();
                    foreach (var aObj in (System.Collections.ArrayList)item["artists"])
                    {
                        var ad = aObj as Dictionary<string, object>;
                        if (ad != null && ad.ContainsKey("name") && ad["name"] != null) names.Add(ad["name"].ToString());
                    }
                    artist = string.Join(", ", names.ToArray());
                }
                string albumName = "";
                string artUrl = "";
                if (item.ContainsKey("album") && item["album"] is Dictionary<string, object>)
                {
                    var alb = (Dictionary<string, object>)item["album"];
                    if (alb.ContainsKey("name") && alb["name"] != null) albumName = alb["name"].ToString();
                    if (alb.ContainsKey("images") && alb["images"] is System.Collections.ArrayList)
                    {
                        var imgs = (System.Collections.ArrayList)alb["images"];
                        if (imgs.Count > 0 && imgs[0] is Dictionary<string, object>)
                        {
                            var img0 = (Dictionary<string, object>)imgs[0];
                            if (img0.ContainsKey("url") && img0["url"] != null) artUrl = img0["url"].ToString();
                        }
                    }
                }
                double durMs = item.ContainsKey("duration_ms") && item["duration_ms"] != null ? Convert.ToDouble(item["duration_ms"]) : 0;
                return new Dictionary<string, object>
                {
                    { "id", trackId },
                    { "title", title },
                    { "artist", artist },
                    { "album", albumName },
                    { "durationMs", durMs },
                    { "artUrl", artUrl }
                };
            }
            catch
            {
                return null;
            }
        }

        public Dictionary<string, object> StatusDto()
        {
            lock (_lock)
            {
                return new Dictionary<string, object>
                {
                    { "connected", !string.IsNullOrEmpty(_refreshToken) || !string.IsNullOrEmpty(_accessToken) },
                    { "active", Active },
                    { "clientId", ClientId ?? "" },
                    { "redirectUri", _redirectUri },
                    { "error", LastError ?? "" }
                };
            }
        }

        private void PollLoop()
        {
            while (_running)
            {
                if (!IsConnected)
                {
                    Thread.Sleep(600);
                    continue;
                }

                try
                {
                    long reqStartTicks = DateTime.UtcNow.Ticks;
                    string json = SpotifyApiRequest("GET", "https://api.spotify.com/v1/me/player/currently-playing");
                    long reqEndTicks = DateTime.UtcNow.Ticks;
                    long midTicks = (reqStartTicks + reqEndTicks) / 2;

                    if (string.IsNullOrEmpty(json))
                    {
                        lock (_lock) { Active = false; IsPlaying = false; }
                        Thread.Sleep(1100);
                        continue;
                    }

                    var root = _json.Deserialize<Dictionary<string, object>>(json);
                    if (root == null || !root.ContainsKey("item") || root["item"] == null)
                    {
                        lock (_lock) { Active = false; IsPlaying = false; }
                        Thread.Sleep(1100);
                        continue;
                    }

                    var item = root["item"] as Dictionary<string, object>;
                    if (item == null) { Thread.Sleep(1000); continue; }

                    bool playing = root.ContainsKey("is_playing") && Convert.ToBoolean(root["is_playing"]);
                    double progMs = root.ContainsKey("progress_ms") && root["progress_ms"] != null ? Convert.ToDouble(root["progress_ms"]) : 0;
                    double durMs = item.ContainsKey("duration_ms") && item["duration_ms"] != null ? Convert.ToDouble(item["duration_ms"]) : 0;
                    string id = item.ContainsKey("id") && item["id"] != null ? item["id"].ToString() : "";
                    string title = item.ContainsKey("name") && item["name"] != null ? item["name"].ToString() : "";

                    string artist = "";
                    if (item.ContainsKey("artists") && item["artists"] is System.Collections.ArrayList)
                    {
                        var names = new List<string>();
                        foreach (var aObj in (System.Collections.ArrayList)item["artists"])
                        {
                            var ad = aObj as Dictionary<string, object>;
                            if (ad != null && ad.ContainsKey("name") && ad["name"] != null) names.Add(ad["name"].ToString());
                        }
                        artist = string.Join(", ", names.ToArray());
                    }

                    string albumName = "";
                    string artUrl = "";
                    if (item.ContainsKey("album") && item["album"] is Dictionary<string, object>)
                    {
                        var alb = (Dictionary<string, object>)item["album"];
                        if (alb.ContainsKey("name") && alb["name"] != null) albumName = alb["name"].ToString();
                        if (alb.ContainsKey("images") && alb["images"] is System.Collections.ArrayList)
                        {
                            var imgs = (System.Collections.ArrayList)alb["images"];
                            if (imgs.Count > 0 && imgs[0] is Dictionary<string, object>)
                            {
                                var img0 = (Dictionary<string, object>)imgs[0];
                                if (img0.ContainsKey("url") && img0["url"] != null) artUrl = img0["url"].ToString();
                            }
                        }
                    }

                    byte[] downloadedArt = null;
                    if (!string.IsNullOrEmpty(artUrl) && id != _artTrackId)
                    {
                        try
                        {
                            using (var wc = new WebClient()) downloadedArt = wc.DownloadData(artUrl);
                        }
                        catch {}
                    }

                    lock (_lock)
                    {
                        Active = !string.IsNullOrEmpty(title);
                        IsPlaying = playing;
                        SpotifyId = id;
                        Title = title;
                        Artist = artist;
                        Album = albumName;
                        ProgressMs = progMs;
                        DurationMs = durMs;
                        CapturedUtcTicks = midTicks;
                        LastError = "";
                        if (downloadedArt != null && downloadedArt.Length > 0)
                        {
                            ArtBytes = downloadedArt;
                            _artTrackId = id;
                        }
                    }
                }
                catch (WebException wex)
                {
                    try
                    {
                        var hr = wex.Response as HttpWebResponse;
                        if (hr != null && (int)hr.StatusCode == 429) Thread.Sleep(3000);
                        else if (hr != null && (int)hr.StatusCode == 401) { lock (_lock) { _expiresAtUtcMs = 0; } }
                    }
                    catch {}
                }
                catch {}

                Thread.Sleep(850);
            }
        }
    }

    // --- Shared Media State (Updated by PowerShell GSMTC loop + fused with Spotify API) ---
    public class MediaStateStore
    {
        private readonly object _lock = new object();
        public bool HasSession;
        public string SourceApp = "";
        public string Title = "";
        public string Artist = "";
        public string Album = "";
        public string Status = "None";
        public double BasePositionMs = 0;
        public double DurationMs = 0;
        public double PlaybackRate = 1.0;
        public long LastUpdatedUtcTicks = 0;
        public long PolledUtcTicks = 0;
        public bool HasThumbnail = false;
        public string TrackKey = "";
        public byte[] ThumbnailBytes = null;
        public string ThumbnailMime = "image/jpeg";

        public readonly ConcurrentQueue<string> ControlQueue = new ConcurrentQueue<string>();

        public void Update(bool hasSession, string sourceApp, string title, string artist, string album,
            string status, double basePosMs, double durationMs, double playbackRate, long lastUpdatedTicks, string trackKey)
        {
            lock (_lock)
            {
                HasSession = hasSession;
                SourceApp = sourceApp ?? "";
                Title = title ?? "";
                Artist = artist ?? "";
                Album = album ?? "";
                Status = status ?? "None";
                BasePositionMs = basePosMs;
                DurationMs = durationMs;
                PlaybackRate = playbackRate > 0 ? playbackRate : 1.0;
                LastUpdatedUtcTicks = lastUpdatedTicks;
                PolledUtcTicks = DateTime.UtcNow.Ticks;
                TrackKey = trackKey ?? "";
            }
        }

        public void SetThumbnail(string trackKey, byte[] bytes, string mime)
        {
            lock (_lock)
            {
                if (TrackKey == trackKey || string.IsNullOrEmpty(TrackKey))
                {
                    ThumbnailBytes = bytes;
                    ThumbnailMime = mime ?? "image/jpeg";
                    HasThumbnail = bytes != null && bytes.Length > 0;
                }
            }
        }

        public void ClearThumbnail()
        {
            lock (_lock)
            {
                ThumbnailBytes = null;
                HasThumbnail = false;
            }
        }

        public byte[] GetThumbnail(out string mime)
        {
            lock (_lock)
            {
                mime = ThumbnailMime;
                return ThumbnailBytes;
            }
        }

        public Dictionary<string, object> Snapshot(SpotifyApiBridge spotify)
        {
            lock (_lock)
            {
                double pos = BasePositionMs;
                if (Status == "Playing" && LastUpdatedUtcTicks > 0)
                {
                    double elapsedMs = (DateTime.UtcNow.Ticks - LastUpdatedUtcTicks) / 10000.0;
                    if (elapsedMs > 0) pos += elapsedMs * PlaybackRate;
                    if (DurationMs > 0 && pos > DurationMs) pos = DurationMs;
                }

                bool spConnected = spotify != null && spotify.IsConnected;
                bool spActive = spotify != null && spotify.Active;

                // Fuse Spotify Web API authoritative progress & art when playing via Spotify
                if (spActive && (spotify.IsPlaying || !HasSession || Status != "Playing"))
                {
                    double spPos = spotify.ProgressMs;
                    if (spotify.IsPlaying && spotify.CapturedUtcTicks > 0)
                    {
                        double spElapsed = (DateTime.UtcNow.Ticks - spotify.CapturedUtcTicks) / 10000.0;
                        if (spElapsed > 0) spPos += spElapsed;
                        if (spotify.DurationMs > 0 && spPos > spotify.DurationMs) spPos = spotify.DurationMs;
                    }

                    bool sameAsGsmtc = HasSession && string.Equals(Title, spotify.Title, StringComparison.OrdinalIgnoreCase);
                    // Respect instant GSMTC pause/play transition if local Spotify.exe is active on same track
                    bool playingNow = sameAsGsmtc && SourceApp.IndexOf("Spotify", StringComparison.OrdinalIgnoreCase) >= 0
                        ? (Status == "Playing")
                        : spotify.IsPlaying;

                    double finalPos = spPos;
                    if (sameAsGsmtc && playingNow && Math.Abs(pos - spPos) < 450 && pos > 0)
                        finalPos = pos; // GSMTC is smoothly tracking within 450ms of Spotify API

                    return new Dictionary<string, object>
                    {
                        { "hasSession", true },
                        { "sourceApp", "Spotify API" },
                        { "title", spotify.Title },
                        { "artist", spotify.Artist },
                        { "album", spotify.Album },
                        { "status", playingNow ? "Playing" : "Paused" },
                        { "playbackRate", 1.0 },
                        { "positionMs", Math.Round(finalPos, 1) },
                        { "durationMs", Math.Round(spotify.DurationMs, 1) },
                        { "hasThumbnail", (spotify.ArtBytes != null && spotify.ArtBytes.Length > 0) || HasThumbnail },
                        { "trackKey", spotify.Artist + "||" + spotify.Title },
                        { "spotifyConnected", spConnected },
                        { "spotifyActive", true },
                        { "serverUtcMs", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                    };
                }

                return new Dictionary<string, object>
                {
                    { "hasSession", HasSession },
                    { "sourceApp", SourceApp },
                    { "title", Title },
                    { "artist", Artist },
                    { "album", Album },
                    { "status", Status },
                    { "playbackRate", PlaybackRate },
                    { "positionMs", Math.Round(pos, 1) },
                    { "durationMs", Math.Round(DurationMs, 1) },
                    { "hasThumbnail", HasThumbnail },
                    { "trackKey", TrackKey },
                    { "spotifyConnected", spConnected },
                    { "spotifyActive", spActive },
                    { "serverUtcMs", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                };
            }
        }
    }

    // --- Fast Multi-threaded HTTP Server + LRCLIB Proxy/Cache + Spotify OAuth ---
    public class WebBridgeServer
    {
        private readonly HttpListener _listener = new HttpListener();
        private readonly string _webDir;
        private readonly string _cacheDir;
        private readonly MediaStateStore _media;
        private readonly AudioSpectrumEngine _audio;
        private readonly SpotifyApiBridge _spotify;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
        private volatile bool _running = true;
        public volatile bool ShutdownRequested = false;

        public WebBridgeServer(int port, string webDir, string cacheDir, MediaStateStore media, AudioSpectrumEngine audio, SpotifyApiBridge spotify)
        {
            _webDir = Path.GetFullPath(webDir);
            _cacheDir = Path.GetFullPath(cacheDir);
            _media = media;
            _audio = audio;
            _spotify = spotify;
            _listener.Prefixes.Add("http://127.0.0.1:" + port + "/");
        }

        public void Start()
        {
            _listener.Start();
            var t = new Thread(AcceptLoop) { IsBackground = true };
            t.Start();
        }

        public void Stop()
        {
            _running = false;
            try { _listener.Stop(); } catch {}
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    var ctx = _listener.GetContext();
                    ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx));
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private void HandleRequest(HttpListenerContext ctx)
        {
            var req = ctx.Request;
            var res = ctx.Response;
            res.Headers.Add("Cache-Control", "no-store");

            try
            {
                string path = req.Url.AbsolutePath;

                if (path == "/api/state")
                {
                    var snap = _media.Snapshot(_spotify);
                    float peak;
                    float[] bands = new float[24];
                    _audio.GetSnapshot(out peak, bands);
                    snap["audioPeak"] = Math.Round(peak, 4);
                    snap["spectrum"] = bands;
                    WriteJson(res, 200, snap);
                    return;
                }

                if (path == "/api/spotify/status")
                {
                    WriteJson(res, 200, _spotify.StatusDto());
                    return;
                }

                if (path == "/api/spotify/login")
                {
                    string clientId = req.QueryString["clientId"] ?? "";
                    try
                    {
                        string authUrl = _spotify.BuildLoginUrl(clientId);
                        res.StatusCode = 302;
                        res.RedirectLocation = authUrl;
                        res.Close();
                    }
                    catch (Exception ex)
                    {
                        WriteString(res, 400, "text/plain; charset=utf-8", ex.Message);
                    }
                    return;
                }

                if (path == "/api/spotify/callback")
                {
                    string code = req.QueryString["code"] ?? "";
                    string state = req.QueryString["state"] ?? "";
                    string err = req.QueryString["error"] ?? "";
                    string msg;
                    bool ok = string.IsNullOrEmpty(err) && !string.IsNullOrEmpty(code) && _spotify.HandleCallback(code, state, out msg);
                    string html = ok
                        ? "<html><body style='background:#05070e;color:#86efac;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;'><h2>Spotify Connected!</h2><p>You can close this tab and return to LyricTV.</p><script>setTimeout(()=>window.close(),1200);</script></body></html>"
                        : "<html><body style='background:#05070e;color:#fca5a5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;'><h2>Spotify Auth Failed</h2><p>" + WebUtility.HtmlEncode(string.IsNullOrEmpty(err) ? "Authorization error" : err) + "</p></body></html>";
                    WriteString(res, ok ? 200 : 400, "text/html; charset=utf-8", html);
                    return;
                }

                if (path == "/api/spotify/disconnect" && req.HttpMethod == "POST")
                {
                    _spotify.Disconnect();
                    WriteJson(res, 200, new Dictionary<string, object> { { "ok", true } });
                    return;
                }

                if (path == "/api/artwork")
                {
                    string mime = "image/jpeg";
                    byte[] bytes = (_spotify != null && _spotify.Active && _spotify.ArtBytes != null && _spotify.ArtBytes.Length > 0)
                        ? _spotify.ArtBytes
                        : _media.GetThumbnail(out mime);
                    if (bytes == null || bytes.Length == 0)
                    {
                        res.StatusCode = 404;
                        res.Close();
                        return;
                    }
                    res.StatusCode = 200;
                    res.ContentType = mime;
                    res.ContentLength64 = bytes.Length;
                    res.OutputStream.Write(bytes, 0, bytes.Length);
                    res.Close();
                    return;
                }

                if (path == "/api/spotify/import-lyrics")
                {
                    string rawUrl = req.QueryString["url"] ?? "";
                    string resJson = ImportSpotifyLyrics(rawUrl);
                    WriteString(res, 200, "application/json; charset=utf-8", resJson);
                    return;
                }

                if (path == "/api/control" && req.HttpMethod == "POST")
                {
                    string action = req.QueryString["action"] ?? "";
                    long posMs = 0;
                    long.TryParse(req.QueryString["positionMs"] ?? "0", out posMs);
                    if (!string.IsNullOrEmpty(action))
                    {
                        bool handledBySpotify = false;
                        if (_spotify != null && _spotify.Active && (!_media.HasSession || _media.SourceApp.IndexOf("Spotify", StringComparison.OrdinalIgnoreCase) >= 0))
                        {
                            handledBySpotify = _spotify.SendControl(action, _spotify.IsPlaying, posMs);
                        }
                        if (!handledBySpotify)
                        {
                            if (action == "seek") _media.ControlQueue.Enqueue("seek:" + Math.Max(0L, posMs));
                            else _media.ControlQueue.Enqueue(action);
                        }
                    }
                    WriteJson(res, 200, new Dictionary<string, object> { { "ok", true } });
                    return;
                }

                if (path == "/api/lyrics")
                {
                    string title = req.QueryString["title"] ?? "";
                    string artist = req.QueryString["artist"] ?? "";
                    string album = req.QueryString["album"] ?? "";
                    double durSec = 0;
                    double.TryParse(req.QueryString["duration"] ?? "0", out durSec);
                    var result = FetchLyrics(title, artist, album, durSec);
                    WriteString(res, 200, "application/json; charset=utf-8", result);
                    return;
                }

                if (path == "/api/lyrics/search")
                {
                    string q = req.QueryString["q"] ?? "";
                    string json = SearchLrclibRaw(q);
                    WriteString(res, 200, "application/json; charset=utf-8", json);
                    return;
                }

                if (path == "/api/lyrics/custom" && req.HttpMethod == "POST")
                {
                    using (var sr = new StreamReader(req.InputStream, Encoding.UTF8))
                    {
                        string body = sr.ReadToEnd();
                        var obj = _json.Deserialize<Dictionary<string, object>>(body);
                        string title = obj.ContainsKey("title") ? Convert.ToString(obj["title"]) : "";
                        string artist = obj.ContainsKey("artist") ? Convert.ToString(obj["artist"]) : "";
                        double durSec = obj.ContainsKey("durationSec") ? Convert.ToDouble(obj["durationSec"]) : 0;
                        string synced = obj.ContainsKey("syncedLyrics") ? Convert.ToString(obj["syncedLyrics"]) : "";
                        string plain = obj.ContainsKey("plainLyrics") ? Convert.ToString(obj["plainLyrics"]) : "";
                        string key = CacheKey(artist, title, durSec);
                        var cacheObj = new Dictionary<string, object>
                        {
                            { "found", true },
                            { "source", "custom" },
                            { "trackName", title },
                            { "artistName", artist },
                            { "syncedLyrics", synced },
                            { "plainLyrics", plain }
                        };
                        string outJson = _json.Serialize(cacheObj);
                        File.WriteAllText(Path.Combine(_cacheDir, key + ".json"), outJson, Encoding.UTF8);
                        WriteString(res, 200, "application/json; charset=utf-8", outJson);
                    }
                    return;
                }

                if (path == "/api/shutdown" && req.HttpMethod == "POST")
                {
                    WriteJson(res, 200, new Dictionary<string, object> { { "ok", true } });
                    ShutdownRequested = true;
                    return;
                }

                ServeStaticFile(res, path);
            }
            catch (Exception ex)
            {
                try
                {
                    WriteJson(res, 500, new Dictionary<string, object> { { "error", ex.Message } });
                }
                catch {}
            }
        }

        private void ServeStaticFile(HttpListenerResponse res, string urlPath)
        {
            if (urlPath == "/" || string.IsNullOrEmpty(urlPath)) urlPath = "/index.html";
            string rel = urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            string full = Path.GetFullPath(Path.Combine(_webDir, rel));

            if (!full.StartsWith(_webDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
            {
                res.StatusCode = 404;
                res.Close();
                return;
            }

            byte[] bytes = File.ReadAllBytes(full);
            res.StatusCode = 200;
            res.ContentType = GetMimeType(full);
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
            res.Close();
        }

        private string GetMimeType(string file)
        {
            string ext = Path.GetExtension(file).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".woff2": return "font/woff2";
                default: return "application/octet-stream";
            }
        }

        private void WriteJson(HttpListenerResponse res, int code, object obj)
        {
            WriteString(res, code, "application/json; charset=utf-8", _json.Serialize(obj));
        }

        private void WriteString(HttpListenerResponse res, int code, string mime, string text)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            res.StatusCode = code;
            res.ContentType = mime;
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
            res.Close();
        }

        private string CacheKey(string artist, string title, double durationSec)
        {
            int durBucket = durationSec > 5 ? (int)Math.Round(durationSec / 4.0) * 4 : 0;
            string norm = ("v2|" + CleanMeta(artist) + "|" + CleanMeta(title) + "|" + durBucket).ToLowerInvariant().Trim();
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(norm));
                var sb = new StringBuilder(16);
                for (int i = 0; i < 12; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private string CleanMeta(string s)
        {
            if (string.IsNullOrWhiteSpace(s)) return "";
            s = Regex.Replace(s, @"\s*-\s*Topic$", "", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s*\|.*$", "", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s*[\(\[](Official\s*(Music\s*)?Video|Official\s*Audio|Lyrics?|Lyric\s*Video|Kinetic\s*Typography.*|HD|4K|Visualizer|Explicit|Remaster(ed)?(\s*\d{4})?|Audio)[\)\]]", "", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s*(ft\.|feat\.)\s+[^-\(\[]+", "", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s+", " ").Trim();
            return s;
        }

        private string HttpGet(string url)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.UserAgent = "LyricTV/1.0 (https://github.com/lyrictv)";
            req.Timeout = 7000;
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private string SearchLrclibRaw(string q)
        {
            if (string.IsNullOrWhiteSpace(q)) return "[]";
            try
            {
                return HttpGet("https://lrclib.net/api/search?q=" + Uri.EscapeDataString(q));
            }
            catch
            {
                return "[]";
            }
        }

        private string ImportSpotifyLyrics(string rawUrl)
        {
            string title = "";
            string artist = "";
            string album = "";
            double durMs = 0;
            string artUrl = "";
            string trackId = "";

            if (!string.IsNullOrWhiteSpace(rawUrl))
            {
                var m = Regex.Match(rawUrl.Trim(), @"(?:spotify\.com/(?:intl-[a-z]+/)?track/|spotify:track:)([A-Za-z0-9]{22})", RegexOptions.IgnoreCase);
                if (m.Success) trackId = m.Groups[1].Value;
                else if (Regex.IsMatch(rawUrl.Trim(), @"^[A-Za-z0-9]{22}$")) trackId = rawUrl.Trim();
            }

            if (!string.IsNullOrEmpty(trackId))
            {
                var meta = _spotify != null ? _spotify.GetTrackMetaById(trackId) : null;
                if (meta != null)
                {
                    title = Convert.ToString(meta["title"] ?? "");
                    artist = Convert.ToString(meta["artist"] ?? "");
                    album = Convert.ToString(meta["album"] ?? "");
                    durMs = Convert.ToDouble(meta["durationMs"]);
                    artUrl = Convert.ToString(meta["artUrl"] ?? "");
                }
                else
                {
                    // Public Spotify track fallback (works even without OAuth PKCE)
                    try
                    {
                        string spUrl = "https://open.spotify.com/track/" + Uri.EscapeDataString(trackId);
                        string oembedJson = HttpGet("https://open.spotify.com/oembed?url=" + Uri.EscapeDataString(spUrl));
                        var oe = _json.Deserialize<Dictionary<string, object>>(oembedJson);
                        if (oe != null)
                        {
                            if (oe.ContainsKey("title") && oe["title"] != null) title = oe["title"].ToString();
                            if (oe.ContainsKey("thumbnail_url") && oe["thumbnail_url"] != null) artUrl = oe["thumbnail_url"].ToString();
                        }
                        string html = HttpGet(spUrl);
                        var tm = Regex.Match(html, @"<title>([^<]+)</title>", RegexOptions.IgnoreCase);
                        if (tm.Success)
                        {
                            string tRaw = WebUtility.HtmlDecode(tm.Groups[1].Value);
                            var pm = Regex.Match(tRaw, @"^(.+?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.+?)\s*\|\s*Spotify", RegexOptions.IgnoreCase);
                            if (pm.Success)
                            {
                                title = pm.Groups[1].Value.Trim();
                                artist = pm.Groups[2].Value.Trim();
                            }
                        }
                        if (string.IsNullOrEmpty(artist))
                        {
                            var dm = Regex.Match(html, @"property=""og:description""\s+content=""([^""]+)""", RegexOptions.IgnoreCase);
                            if (dm.Success)
                            {
                                string desc = WebUtility.HtmlDecode(dm.Groups[1].Value);
                                var parts = desc.Split(new[] { " · " }, StringSplitOptions.None);
                                if (parts.Length >= 1) artist = parts[0].Trim();
                            }
                        }
                    }
                    catch {}
                }
            }
            else if (_spotify != null && _spotify.Active)
            {
                var snap = _media.Snapshot(_spotify);
                title = snap.ContainsKey("title") ? Convert.ToString(snap["title"] ?? "") : "";
                artist = snap.ContainsKey("artist") ? Convert.ToString(snap["artist"] ?? "") : "";
                album = snap.ContainsKey("album") ? Convert.ToString(snap["album"] ?? "") : "";
                durMs = snap.ContainsKey("durationMs") ? Convert.ToDouble(snap["durationMs"]) : 0;
            }
            else
            {
                var snap = _media.Snapshot(null);
                title = snap.ContainsKey("title") ? Convert.ToString(snap["title"] ?? "") : "";
                artist = snap.ContainsKey("artist") ? Convert.ToString(snap["artist"] ?? "") : "";
                album = snap.ContainsKey("album") ? Convert.ToString(snap["album"] ?? "") : "";
                durMs = snap.ContainsKey("durationMs") ? Convert.ToDouble(snap["durationMs"]) : 0;
            }

            if (string.IsNullOrWhiteSpace(title))
            {
                return _json.Serialize(new Dictionary<string, object> { { "ok", false }, { "found", false }, { "error", "No Spotify track detected or invalid link." } });
            }

            string lyrJson = FetchLyrics(title, artist, album, durMs / 1000.0, true);
            var lyrObj = _json.Deserialize<Dictionary<string, object>>(lyrJson) ?? new Dictionary<string, object>();
            lyrObj["ok"] = true;
            lyrObj["importedTitle"] = title;
            lyrObj["importedArtist"] = artist;
            lyrObj["importedAlbum"] = album;
            lyrObj["durationMs"] = durMs;
            if (!string.IsNullOrEmpty(artUrl)) lyrObj["artworkUrl"] = artUrl;
            return _json.Serialize(lyrObj);
        }

        private string FetchLyrics(string rawTitle, string rawArtist, string album, double durationSec)
        {
            return FetchLyrics(rawTitle, rawArtist, album, durationSec, false);
        }

        private string FetchLyrics(string rawTitle, string rawArtist, string album, double durationSec, bool forceRefresh)
        {
            string title = CleanMeta(rawTitle);
            string artist = CleanMeta(rawArtist);

            // Handle YouTube "Artist - Title" when artist field is channel name or empty
            if (title.Contains(" - ") && (string.IsNullOrEmpty(artist) || rawTitle.Contains("Official") || rawArtist.EndsWith("VEVO", StringComparison.OrdinalIgnoreCase)))
            {
                var parts = title.Split(new[] { " - " }, 2, StringSplitOptions.None);
                if (parts.Length == 2 && parts[0].Length < 45)
                {
                    artist = CleanMeta(parts[0]);
                    title = CleanMeta(parts[1]);
                }
            }

            if (string.IsNullOrWhiteSpace(title))
            {
                return _json.Serialize(new Dictionary<string, object> { { "found", false } });
            }

            // If player omitted duration, look up exact track duration from iTunes so LRCLIB matches the exact studio cut
            if (durationSec <= 10)
            {
                durationSec = LookupItunesDurationSec(artist, title);
            }

            string cacheFile = Path.Combine(_cacheDir, CacheKey(artist, title, durationSec) + ".json");
            if (!forceRefresh && File.Exists(cacheFile))
            {
                try { return File.ReadAllText(cacheFile, Encoding.UTF8); } catch {}
            }

            Dictionary<string, object> best = null;

            // 1. Try exact /api/get if artist + title + duration exist
            if (!string.IsNullOrEmpty(artist) && durationSec > 10)
            {
                try
                {
                    string url = "https://lrclib.net/api/get?track_name=" + Uri.EscapeDataString(title)
                        + "&artist_name=" + Uri.EscapeDataString(artist)
                        + (string.IsNullOrEmpty(album) ? "" : "&album_name=" + Uri.EscapeDataString(album))
                        + "&duration=" + ((int)Math.Round(durationSec));
                    string body = HttpGet(url);
                    best = _json.Deserialize<Dictionary<string, object>>(body);
                }
                catch {}
            }

            // 2. Fallback /api/search with track_name & artist_name, then general q
            if (best == null || !HasSynced(best))
            {
                var candidates = new List<Dictionary<string, object>>();
                try
                {
                    if (!string.IsNullOrEmpty(artist))
                    {
                        string u = "https://lrclib.net/api/search?track_name=" + Uri.EscapeDataString(title) + "&artist_name=" + Uri.EscapeDataString(artist);
                        var list = _json.Deserialize<List<Dictionary<string, object>>>(HttpGet(u));
                        if (list != null) candidates.AddRange(list);
                    }
                }
                catch {}

                if (candidates.Count == 0)
                {
                    try
                    {
                        string q = string.IsNullOrEmpty(artist) ? title : (artist + " " + title);
                        var list = _json.Deserialize<List<Dictionary<string, object>>>(HttpGet("https://lrclib.net/api/search?q=" + Uri.EscapeDataString(q)));
                        if (list != null) candidates.AddRange(list);
                    }
                    catch {}
                }

                // 3. If still empty (e.g. YouTube uploader channel in artist field), search title alone
                if (candidates.Count == 0 && !string.IsNullOrEmpty(artist))
                {
                    try
                    {
                        string qTitle = title.Replace(" - ", " ");
                        var list = _json.Deserialize<List<Dictionary<string, object>>>(HttpGet("https://lrclib.net/api/search?q=" + Uri.EscapeDataString(qTitle)));
                        if (list != null) candidates.AddRange(list);
                    }
                    catch {}
                }

                if (candidates.Count > 0)
                {
                    Dictionary<string, object> picked = null;
                    double bestScore = -1e9;
                    string lowTitle = title.ToLowerInvariant();
                    string lowArtist = artist.ToLowerInvariant();
                    string[] variantTags = new[] { "sped up", "slowed", "reverb", "instrumental", "karaoke", "live", "remix", "acoustic", "cover" };

                    foreach (var c in candidates)
                    {
                        bool hasSync = HasSynced(c);
                        bool hasPlain = c.ContainsKey("plainLyrics") && c["plainLyrics"] != null && !string.IsNullOrWhiteSpace(c["plainLyrics"].ToString());
                        if (!hasSync && !hasPlain) continue;

                        double score = hasSync ? 1000.0 : 100.0;
                        string cTitle = (c.ContainsKey("trackName") && c["trackName"] != null ? c["trackName"].ToString() : "").ToLowerInvariant();
                        string cArtist = (c.ContainsKey("artistName") && c["artistName"] != null ? c["artistName"].ToString() : "").ToLowerInvariant();

                        if (!string.IsNullOrEmpty(lowTitle) && cTitle == lowTitle) score += 150.0;
                        else if (!string.IsNullOrEmpty(lowTitle) && cTitle.Contains(lowTitle)) score += 60.0;
                        if (!string.IsNullOrEmpty(lowArtist) && cArtist.Contains(lowArtist)) score += 120.0;

                        foreach (string tag in variantTags)
                        {
                            if (cTitle.Contains(tag) && !lowTitle.Contains(tag)) score -= 320.0;
                        }

                        if (durationSec > 5 && c.ContainsKey("duration") && c["duration"] != null)
                        {
                            double cd = Convert.ToDouble(c["duration"]);
                            score -= Math.Abs(cd - durationSec) * 18.0;
                        }
                        if (score > bestScore)
                        {
                            bestScore = score;
                            picked = c;
                        }
                    }
                    if (picked != null) best = picked;
                }
            }

            if (best != null)
            {
                double lyrDur = (best.ContainsKey("duration") && best["duration"] != null) ? Convert.ToDouble(best["duration"]) : 0;
                var outObj = new Dictionary<string, object>
                {
                    { "found", true },
                    { "source", "lrclib" },
                    { "trackName", best.ContainsKey("trackName") ? best["trackName"] : title },
                    { "artistName", best.ContainsKey("artistName") ? best["artistName"] : artist },
                    { "lyricsDurationSec", lyrDur },
                    { "syncedLyrics", best.ContainsKey("syncedLyrics") && best["syncedLyrics"] != null ? best["syncedLyrics"] : "" },
                    { "plainLyrics", best.ContainsKey("plainLyrics") && best["plainLyrics"] != null ? best["plainLyrics"] : "" }
                };
                string outJson = _json.Serialize(outObj);
                try { File.WriteAllText(cacheFile, outJson, Encoding.UTF8); } catch {}
                return outJson;
            }

            return _json.Serialize(new Dictionary<string, object> { { "found", false }, { "cleanTitle", title }, { "cleanArtist", artist } });
        }

        private double LookupItunesDurationSec(string artist, string title)
        {
            try
            {
                string term = string.IsNullOrEmpty(artist) ? title : (artist + " " + title);
                string json = HttpGet("https://itunes.apple.com/search?term=" + Uri.EscapeDataString(term) + "&entity=song&limit=1");
                var root = _json.Deserialize<Dictionary<string, object>>(json);
                if (root != null && root.ContainsKey("results") && root["results"] is System.Collections.ArrayList)
                {
                    var arr = (System.Collections.ArrayList)root["results"];
                    if (arr.Count > 0 && arr[0] is Dictionary<string, object>)
                    {
                        var item = (Dictionary<string, object>)arr[0];
                        if (item.ContainsKey("trackTimeMillis") && item["trackTimeMillis"] != null)
                        {
                            return Convert.ToDouble(item["trackTimeMillis"]) / 1000.0;
                        }
                    }
                }
            }
            catch {}
            return 0;
        }

        private bool HasSynced(Dictionary<string, object> d)
        {
            return d != null && d.ContainsKey("syncedLyrics") && d["syncedLyrics"] != null && !string.IsNullOrWhiteSpace(d["syncedLyrics"].ToString());
        }
    }
}
'@

Add-Type -TypeDefinition $csharpCode -ReferencedAssemblies @("System.Web.Extensions", "System.Net")

$mediaStore = New-Object LyricTV.MediaStateStore
$audioEngine = New-Object LyricTV.AudioSpectrumEngine
$audioEngine.Start()

$spotifyBridge = New-Object LyricTV.SpotifyApiBridge($CacheDir, $Port)
$spotifyBridge.Start()

$server = New-Object LyricTV.WebBridgeServer($Port, $WebDir, $CacheDir, $mediaStore, $audioEngine, $spotifyBridge)
$server.Start()

$url = "http://127.0.0.1:$Port/"
Write-Host "LyricTV server running at $url"

if (-not $NoBrowser) {
    $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
    if (!(Test-Path $edge)) { $edge = "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe" }
    if (Test-Path $edge) {
        if ($Fullscreen) {
            $profDir = Join-Path $env:LOCALAPPDATA "LyricTV\edge_profile"
            New-Item -ItemType Directory -Force -Path $profDir | Out-Null
            Start-Process -FilePath $edge -ArgumentList "--app=$url", "--start-fullscreen", "--user-data-dir=`"$profDir`""
        } else {
            Start-Process -FilePath $edge -ArgumentList "--app=$url", "--window-size=1440,860"
        }
    } else {
        Start-Process $url
    }
}

# Initialize WinRT GSMTC Manager
$gsmtcMgr = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$lastTrackKey = ""

function Select-BestSession($mgr) {
    try {
        $sessions = $mgr.GetSessions()
        if ($null -eq $sessions -or $sessions.Count -eq 0) { return $mgr.GetCurrentSession() }
        $cur = $mgr.GetCurrentSession()
        $best = $null
        $bestScore = -1
        foreach ($s in $sessions) {
            $pb = $s.GetPlaybackInfo()
            $isPlaying = ($pb -and $pb.PlaybackStatus.ToString() -eq "Playing")
            $app = if ($s.SourceAppUserModelId) { $s.SourceAppUserModelId } else { "" }
            $score = 0
            if ($isPlaying) { $score += 100 }
            if ($app -match "Spotify") { $score += 40 }
            if ($cur -and $cur.SourceAppUserModelId -eq $app) { $score += 5 }
            if ($score -gt $bestScore) {
                $bestScore = $score
                $best = $s
            }
        }
        return $best
    } catch {
        return $mgr.GetCurrentSession()
    }
}

function Read-ThumbBytes($thumbRef) {
    if ($null -eq $thumbRef) { return $null }
    try {
        $stream = Await-WinRt ($thumbRef.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        $size = [uint32]$stream.Size
        if ($size -le 0 -or $size -gt 8388608) { return $null }
        $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
        Await-WinRt ($reader.LoadAsync($size)) ([uint32]) | Out-Null
        $bytes = New-Object byte[] $size
        $reader.ReadBytes($bytes)
        $mime = $stream.ContentType
        if ([string]::IsNullOrEmpty($mime)) { $mime = "image/jpeg" }
        $reader.Dispose()
        $stream.Dispose()
        return @{ Bytes = $bytes; Mime = $mime }
    } catch {
        return $null
    }
}

try {
    while (-not $server.ShutdownRequested) {
        $session = Select-BestSession $gsmtcMgr
        if ($null -ne $session) {
            # Process any queued media control commands
            $cmd = ""
            while ($mediaStore.ControlQueue.TryDequeue([ref]$cmd)) {
                try {
                    if ($cmd -eq "toggle") { Await-WinRt ($session.TryTogglePlayPauseAsync()) ([bool]) | Out-Null }
                    elseif ($cmd -eq "next") { Await-WinRt ($session.TrySkipNextAsync()) ([bool]) | Out-Null }
                    elseif ($cmd -eq "prev") { Await-WinRt ($session.TrySkipPreviousAsync()) ([bool]) | Out-Null }
                    elseif ($cmd.StartsWith("seek:")) {
                        $ms = 0.0
                        if ([double]::TryParse($cmd.Substring(5), [ref]$ms)) {
                            $ticks = [int64]([TimeSpan]::FromMilliseconds([Math]::Max(0.0, $ms)).Ticks)
                            Await-WinRt ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]) | Out-Null
                        }
                    }
                } catch {}
            }

            try {
                $props = Await-WinRt ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
                $pb = $session.GetPlaybackInfo()
                $tl = $session.GetTimelineProperties()

                $title = if ($props.Title) { $props.Title } else { "" }
                $artist = if ($props.Artist) { $props.Artist } else { "" }
                $album = if ($props.AlbumTitle) { $props.AlbumTitle } else { "" }
                $status = if ($pb) { $pb.PlaybackStatus.ToString() } else { "None" }
                $rate = if ($pb -and $null -ne $pb.PlaybackRate) { [double]$pb.PlaybackRate } else { 1.0 }
                $srcApp = if ($session.SourceAppUserModelId) { $session.SourceAppUserModelId } else { "" }

                $posMs = if ($tl) { $tl.Position.TotalMilliseconds } else { 0.0 }
                $durMs = if ($tl) { $tl.EndTime.TotalMilliseconds } else { 0.0 }
                $updTicks = if ($tl -and $tl.LastUpdatedTime.UtcTicks -gt 0) { $tl.LastUpdatedTime.UtcTicks } else { [DateTime]::UtcNow.Ticks }
                $trackKey = "$artist||$title"

                $mediaStore.Update($true, $srcApp, $title, $artist, $album, $status, $posMs, $durMs, $rate, $updTicks, $trackKey)

                if ($trackKey -ne $lastTrackKey -and -not [string]::IsNullOrWhiteSpace($title)) {
                    $lastTrackKey = $trackKey
                    $mediaStore.ClearThumbnail()
                    $thumb = Read-ThumbBytes $props.Thumbnail
                    if ($null -ne $thumb) {
                        $mediaStore.SetThumbnail($trackKey, $thumb.Bytes, $thumb.Mime)
                    }
                }
            } catch {}
        } else {
            if ($lastTrackKey -ne "") {
                $lastTrackKey = ""
                $mediaStore.ClearThumbnail()
            }
            $mediaStore.Update($false, "", "", "", "", "None", 0, 0, 1.0, 0, "")
        }

        Start-Sleep -Milliseconds 80
    }
} finally {
    $spotifyBridge.Stop()
    $audioEngine.Stop()
    $server.Stop()
}
