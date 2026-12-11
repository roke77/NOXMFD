using System;
using System.Collections.Generic;
using System.Threading;
using UnityEngine;

namespace NOXMFD
{
    // Requests originate on Unity's main thread; encoding may finish on a worker.
    // A persistent runner lets accepted requests finish across reader/mission teardown.
    internal sealed class SpriteCaptureQueue : MonoBehaviour
    {
        internal sealed class Request
        {
            internal Sprite Sprite = null!;
            internal SpriteCapture.Encoding Encoding;
            internal bool SynthAlpha;
            internal int Quality, MaxDimension;
            internal Action<byte[]?> Callback = null!;
        }
        static SpriteCaptureQueue? runner;
        readonly Queue<Request> pending = new();
        int inFlight;
        float nextStart;

        internal static bool TryEnqueue(Request request)
        {
            if (runner == null)
            {
                var owner = new GameObject("NOXMFD Sprite Capture Queue");
                DontDestroyOnLoad(owner);
                runner = owner.AddComponent<SpriteCaptureQueue>();
            }
            if (runner.pending.Count >= 256) return false;
            runner.pending.Enqueue(request);
            return true;
        }

        void Update()
        {
            if (pending.Count == 0 || Volatile.Read(ref inFlight) >= 2 || Time.unscaledTime < nextStart) return;
            nextStart = Time.unscaledTime + .05f;
            var request = pending.Dequeue();
            int completed = 0;
            Interlocked.Increment(ref inFlight);
            void Done(byte[]? bytes)
            {
                if (Interlocked.Exchange(ref completed, 1) != 0) return;
                Interlocked.Decrement(ref inFlight);
                request.Callback?.Invoke(bytes);
            }
            try
            {
                if (!SpriteCapture.RequestNow(request.Sprite, request.Encoding, request.SynthAlpha,
                    request.Quality, request.MaxDimension, Done)) Done(null);
            }
            catch (Exception e)
            {
                Plugin.Log?.LogWarning("Deferred sprite capture failed: " + e.Message);
                Done(null);
            }
        }

        void OnDestroy()
        {
            if (ReferenceEquals(runner, this)) runner = null;
            while (pending.Count > 0)
            {
                try { pending.Dequeue().Callback?.Invoke(null); }
                catch (Exception e) { Plugin.Log?.LogWarning("Sprite cancellation callback failed: " + e.Message); }
            }
        }
    }
}
