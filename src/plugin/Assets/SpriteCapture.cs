using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Experimental.Rendering;
using UnityEngine.Rendering;

namespace NOXMFD
{
    // Async sprite → PNG/JPEG capture (docs/performance.md item #A).
    //
    // Capturing a sprite means Blit → read the pixels back off the GPU → encode. Done
    // synchronously on the Unity main thread that stalls the frame hard (~670 ms on map load,
    // plus recurring 17–78 ms stutters whenever a new unit/aircraft type first appears in a
    // busy match), so the readback and encode are kept off the critical path:
    //
    // Requests queue up and Pump starts a few per frame: the RT allocation + Blit stay on the main
    // thread, and one scan can request dozens of sprites (every airframe part, every type icon).
    // The queue belongs to the mission: TelemetryReader pumps it and clears it on teardown, so a
    // queued map can't land in the next mission.
    //
    // Pipeline:
    //   1. (main) Blit the sprite's atlas sub-rect into a temp RT (optionally downscaled).
    //   2. (main) AsyncGPUReadback — no pipeline stall; the callback fires 1–3 frames later.
    //   3. (callback, main) copy the raw bytes out, then offload to a background Task.
    //   4. (background) optional alpha synth + ImageConversion.EncodeArray* → onEncoded(bytes).
    //
    // So neither the GPU readback wait nor the encode runs on the main-thread critical path.
    // onEncoded normally runs on a BACKGROUND thread (TelemetryServer's setters are lock-guarded,
    // so registering there is safe); it receives null on any failure so callers can register a
    // fallback. A request dropped by Clear gets no callback. Falls back to a fully synchronous path
    // on the rare GPU without async readback.
    internal static class SpriteCapture
    {
        internal enum Encoding { Png, Jpg }

        // Same RGBA8 sRGB format on the RT, the readback, and the encode so no conversion is
        // needed and the byte order handed to EncodeArray* is exactly R,G,B,A.
        private const GraphicsFormat Fmt = GraphicsFormat.R8G8B8A8_SRGB;

        // ponytail: caps the number of starts per frame, not their size, so the map's large blit
        // costs the same in its own frame. Budget by pixels if that one start shows up as a hitch.
        private const int StartsPerFrame = 2;

        // Main thread only, like everything that touches it.
        private static readonly Queue<(Action start, Action<byte[]?> onEncoded)> _pending =
            new Queue<(Action, Action<byte[]?>)>();

        // Queue a capture. maxDim>0 caps the longer side (downscale); 0 = native size.
        // quality is JPEG 0–100 (ignored for PNG). Returns false, with no callback, if the sprite
        // has no texture; once queued, every later failure arrives as onEncoded(null).
        public static bool Request(Sprite sprite, Encoding enc, bool synthAlpha, int quality,
                                   int maxDim, Action<byte[]?> onEncoded)
        {
            if (sprite == null || sprite.texture == null) return false;
            _pending.Enqueue((() => Start(sprite, enc, synthAlpha, quality, maxDim, onEncoded), onEncoded));
            return true;
        }

        // TODO: remove this timing once docs/plugin-scan-capture-cost.md records a measured burst.
        // totalMs is what the burst would cost if every capture started in a single frame.
        private static readonly System.Diagnostics.Stopwatch _clock = new System.Diagnostics.Stopwatch();
        private static int _burstCount;
        private static double _burstTotalMs, _burstMaxMs;

        // Starts the next few queued captures. Call once per frame.
        internal static void Pump()
        {
            if (_pending.Count == 0) return;
            _clock.Restart();
            int before = _pending.Count;
            StartNext();
            double ms = _clock.Elapsed.TotalMilliseconds;
            _burstCount += before - _pending.Count;
            _burstTotalMs += ms;
            if (ms > _burstMaxMs) _burstMaxMs = ms;
            if (_pending.Count > 0) return;
            Plugin.Log?.LogInfo($"[NOXMFD] SpriteCapture burst: {_burstCount} starts, total {_burstTotalMs:0.00} ms, worst frame {_burstMaxMs:0.00} ms");
            _burstCount = 0; _burstTotalMs = _burstMaxMs = 0;
        }

        private static void StartNext()
        {
            for (int i = 0; i < StartsPerFrame && _pending.Count > 0; i++)
            {
                var (start, onEncoded) = _pending.Dequeue();
                try { start(); }
                catch (Exception ex)
                {
                    Plugin.Log?.LogWarning($"[NOXMFD] SpriteCapture start failed: {ex.Message}");
                    Deliver(onEncoded, null);
                }
            }
        }

        internal static void Clear()
        {
            _pending.Clear();
            _burstCount = 0; _burstTotalMs = _burstMaxMs = 0;
        }

        private static void Start(Sprite sprite, Encoding enc, bool synthAlpha, int quality,
                                  int maxDim, Action<byte[]?> onEncoded)
        {
            // The sprite can be unloaded while it waits in the queue.
            if (sprite == null || sprite.texture == null) { Deliver(onEncoded, null); return; }

            Texture2D tex = sprite.texture;
            Rect r = sprite.textureRect;
            int rw = Mathf.RoundToInt(r.width);
            int rh = Mathf.RoundToInt(r.height);
            if (rw <= 0 || rh <= 0) { rw = tex.width; rh = tex.height; r = new Rect(0f, 0f, rw, rh); }

            // Same aspect-preserving cap TgpFeed's per-frame downscale uses (TgpFeedSettings.
            // FitWithinMaxDimension) — one implementation instead of two independently-written
            // copies of "scale to fit within a max dimension."
            (int tw, int th) = TgpFeedSettings.FitWithinMaxDimension(rw, rh, maxDim);

            // Atlas-safe sub-rect blit: scale/offset are in normalized source-texture coords, so
            // we copy exactly the sprite's region out of the shared atlas texture.
            Vector2 scale  = new Vector2(r.width / tex.width, r.height / tex.height);
            Vector2 offset = new Vector2(r.x / tex.width,     r.y / tex.height);

            if (SystemInfo.supportsAsyncGPUReadback)
            {
                var rt = new RenderTexture(tw, th, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
                rt.Create();
                Graphics.Blit(tex, rt, scale, offset);
                AsyncGPUReadback.Request(rt, 0, Fmt,
                    req => OnReadback(req, rt, tw, th, enc, synthAlpha, quality, onEncoded));
                return;
            }

            // Synchronous fallback (GPU without async readback): same result, on the main thread.
            RequestSync(tex, scale, offset, tw, th, enc, synthAlpha, quality, onEncoded);
        }

        private static void OnReadback(AsyncGPUReadbackRequest req, RenderTexture rt, int w, int h,
                                       Encoding enc, bool synthAlpha, int quality, Action<byte[]?> onEncoded)
        {
            try
            {
                if (req.hasError) { Deliver(onEncoded, null); return; }

                // The NativeArray is only valid during this callback — copy out before scheduling.
                var data = req.GetData<byte>();
                byte[] bytes = new byte[data.Length];
                data.CopyTo(bytes);

                _ = Task.Run(() => EncodeAndDeliver(bytes, w, h, enc, synthAlpha, quality, onEncoded));
            }
            catch (Exception ex)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] SpriteCapture readback failed: {ex.Message}");
                Deliver(onEncoded, null);
            }
            finally
            {
                rt.Release();
                UnityEngine.Object.Destroy(rt);
            }
        }

        private static void RequestSync(Texture2D tex, Vector2 scale, Vector2 offset, int w, int h,
                                        Encoding enc, bool synthAlpha, int quality, Action<byte[]?> onEncoded)
        {
            RenderTexture rt = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            Texture2D? readable = null;
            RenderTexture prev = RenderTexture.active;
            try
            {
                Graphics.Blit(tex, rt, scale, offset);
                RenderTexture.active = rt;
                readable = new Texture2D(w, h, TextureFormat.RGBA32, false);
                readable.ReadPixels(new Rect(0f, 0f, w, h), 0, 0);
                readable.Apply();

                byte[] bytes = readable.GetRawTextureData();
                EncodeAndDeliver(bytes, w, h, enc, synthAlpha, quality, onEncoded);
            }
            catch (Exception ex)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] SpriteCapture (sync) failed: {ex.Message}");
                Deliver(onEncoded, null);
            }
            finally
            {
                RenderTexture.active = prev;
                if (readable != null) UnityEngine.Object.Destroy(readable);
                RenderTexture.ReleaseTemporary(rt);
            }
        }

        // Pure-CPU: safe on a background thread. ImageConversion.EncodeArray* operate on raw
        // pixel data (no UnityEngine.Object access), so they don't need the main thread.
        private static void EncodeAndDeliver(byte[] rgba, int w, int h, Encoding enc,
                                             bool synthAlpha, int quality, Action<byte[]?> onEncoded)
        {
            try
            {
                if (synthAlpha) SynthesizeAlphaIfOpaque(rgba);
                byte[] outp = enc == Encoding.Jpg
                    ? ImageConversion.EncodeArrayToJPG(rgba, Fmt, (uint)w, (uint)h, 0, quality)
                    : ImageConversion.EncodeArrayToPNG(rgba, Fmt, (uint)w, (uint)h, 0);
                Deliver(onEncoded, outp);
            }
            catch (Exception ex)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] SpriteCapture encode failed: {ex.Message}");
                Deliver(onEncoded, null);
            }
        }

        private static void Deliver(Action<byte[]?> onEncoded, byte[]? bytes)
        {
            try { onEncoded(bytes); }
            catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] SpriteCapture consumer failed: {ex}"); }
        }

        // Icons stored without alpha (DXT1/RGB24) read as fully opaque, so a straight tint gives
        // a solid square. The game draws them light-on-dark, so when an icon comes back with no
        // transparency we derive alpha from luminance. Operates on RGBA bytes (R,G,B,A order).
        private static void SynthesizeAlphaIfOpaque(byte[] px)
        {
            byte minA = 255;
            for (int i = 3; i < px.Length; i += 4)
                if (px[i] < minA) { minA = px[i]; if (minA == 0) return; }  // real transparency — leave it
            if (minA < 250) return;

            for (int i = 0; i < px.Length; i += 4)
            {
                int r = px[i], g = px[i + 1], b = px[i + 2];
                px[i + 3] = (byte)((r * 77 + g * 150 + b * 29) >> 8); // ~Rec.601 luminance
            }
        }
    }
}
