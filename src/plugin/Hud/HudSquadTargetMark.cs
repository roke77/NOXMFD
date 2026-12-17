using System.Collections.Generic;
using NuclearOption.PhysicalHUD;
using TMPro;
using UnityEngine;

namespace NOXMFD
{
    // Issue #49 — two independent glyphs at the top-right corner of a unit's native HUD marker,
    // showing that unit is currently being targeted by someone else in the squad: "*" for the
    // leader, "^" for any other member (one regardless of how many members — a "someone else has it"
    // flag, not a count). Both render in --no-squad teal (colors.css), not the unit's own faction
    // colour, so a squad mark reads as its own thing regardless of what it's stacked on.
    //
    // Any number of units can be squad-targeted at once, so this is a pool of mark pairs keyed by
    // persistentID, where HudFocusMark.cs has one mark. Execution order: see HudFocusMark.cs.
    [DefaultExecutionOrder(10)]
    internal sealed class HudSquadTargetMark : MonoBehaviour
    {
        private static readonly Color Teal = new Color(78f / 255f, 201f / 255f, 201f / 255f, 1f);

        private const float MarkSize = 12f;
        // The member glyph stacks just below the leader's, so both stay readable on one unit.
        private static readonly Vector3 OtherOffset = new Vector3(0f, -1.2f, 0f);

        private sealed class MarkPair
        {
            internal TMP_Text Leader = null!;
            internal TMP_Text Other = null!;
        }

        private readonly Dictionary<uint, MarkPair> _marks = new Dictionary<uint, MarkPair>();
        private readonly HashSet<uint> _targeted = new HashSet<uint>();
        private readonly List<uint> _stale = new List<uint>();

        private void LateUpdate()
        {
            bool isLeader = Squad.IsLeader;
            _targeted.Clear();
            if (isLeader || Squad.IsMember) SquadTargetsStore.CollectTargets(isLeader, _targeted);

            _stale.Clear();
            foreach (uint id in _marks.Keys) if (!_targeted.Contains(id)) _stale.Add(id);
            foreach (uint id in _stale) { DestroyPair(_marks[id]); _marks.Remove(id); }

            if (_targeted.Count == 0 || !PhysicalHudOverlay.TryGetVisorStyle(out PhysicalHUDRoot root, out TMP_Text style))
                return;

            foreach (uint id in _targeted)
            {
                bool visible = PhysicalHudOverlay.TryGetMarkerCorner(root, id, +1f, out Vector3 corner);
                if (!_marks.TryGetValue(id, out MarkPair pair))
                {
                    if (!visible) continue;
                    _marks[id] = pair = new MarkPair
                    {
                        Leader = CreateGlyph("NOXMFD_SquadLeaderMark", "*", style, root.HMDCenter),
                        Other = CreateGlyph("NOXMFD_SquadMemberMark", "^", style, root.HMDCenter),
                    };
                }
                // Off-screen units keep their pair, hidden: a lock sitting right at the edge of view
                // would otherwise rebuild its objects every time it crosses the boundary.
                SetMark(pair.Leader, visible && SquadTargetsStore.IsLeaderTargeting(id, isLeader), corner);
                SetMark(pair.Other, visible && SquadTargetsStore.IsOtherMemberTargeting(id, isLeader), corner + OtherOffset);
            }
        }

        private static TMP_Text CreateGlyph(string name, string glyph, TMP_Text style, Transform parent)
        {
            TMP_Text text = PhysicalHudOverlay.CreateText(name, style, parent, MarkSize, Teal, TextAlignmentOptions.Center);
            text.text = glyph;
            return text;
        }

        private static void SetMark(TMP_Text mark, bool visible, Vector3 position)
        {
            if (mark == null) return;
            if (visible) mark.transform.localPosition = position;
            PhysicalHudOverlay.SetVisible(mark, visible);
        }

        private static void DestroyPair(MarkPair pair)
        {
            if (pair.Leader != null) Destroy(pair.Leader.gameObject);
            if (pair.Other != null) Destroy(pair.Other.gameObject);
        }

        private void OnDestroy()
        {
            foreach (MarkPair pair in _marks.Values) DestroyPair(pair);
            _marks.Clear();
        }
    }
}
