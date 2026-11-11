import { PLAYER_ID } from '../../render/RealmSession';
import { IMPROVEMENT_NAME, TIERS, UNCLAIMED } from '../../sim/realm/Realm';
import { useRealmStore } from '../state/realmStore';

/** How far clear of the cursor the card sits, and roughly how big it is — used to keep it on-screen. */
const OFFSET = 18;
const CARD_WIDTH = 220;
const CARD_HEIGHT = 140;

/**
 * A quick-glance card that follows the cursor over the map, so a county's
 * essentials — whose it is, what stands there — don't require a click and a
 * whole panel just to check. The click-driven `CountyPanel` is still there
 * for actually doing something with it; this is purely a look.
 */
export function HoverInfo() {
  const hoveredCounty = useRealmStore((s) => s.hoveredCounty);
  const selectedCounty = useRealmStore((s) => s.selectedCounty);
  const screenX = useRealmStore((s) => s.hoverScreenX);
  const screenY = useRealmStore((s) => s.hoverScreenY);
  const counties = useRealmStore((s) => s.counties);
  const countyState = useRealmStore((s) => s.countyState);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const phase = useRealmStore((s) => s.phase);

  if (phase !== 'reigning' || hoveredCounty === undefined) return null;
  // Already fully detailed in the panel below — a second copy right next to
  // it is clutter, not help.
  if (hoveredCounty === selectedCounty) return null;

  const info = counties[hoveredCounty];
  const view = countyState[hoveredCounty];
  if (!info || !view) return null;

  const mine = view.owner === PLAYER_ID;
  const holder = view.owner === UNCLAIMED ? undefined : kingdoms[view.owner];

  // Clamped rather than measured — cheap, and close enough that the card
  // never actually runs off an edge of the window.
  const left = Math.min(screenX + OFFSET, Math.max(0, window.innerWidth - CARD_WIDTH - OFFSET));
  const top = Math.min(screenY + OFFSET, Math.max(0, window.innerHeight - CARD_HEIGHT - OFFSET));

  return (
    <div className="hover-info" style={{ left, top }}>
      <strong className="hover-info__name">{view.settlementName ?? info.name}</strong>
      <span className="hover-info__holder">{mine ? 'Your demesne' : (holder?.name ?? 'Unclaimed')}</span>
      {view.tier ? (
        <div className="hover-info__row">
          <span>{TIERS[view.tier].displayName}</span>
          <span>{Math.round(view.population ?? 0).toLocaleString()} people</span>
        </div>
      ) : (
        <div className="hover-info__row">
          <span>{view.improved && view.improvementKind ? IMPROVEMENT_NAME[view.improvementKind] : 'No settlement'}</span>
        </div>
      )}
      {view.garrison ? (
        <div className="hover-info__row">
          <span>Garrison</span>
          <span>{Math.round(view.garrison).toLocaleString()} men</span>
        </div>
      ) : null}
      {view.siege && view.siege.progress > 0 && view.siege.progress < 1 ? (
        <div className="hover-info__row hover-info__row--warn">
          <span>{view.siege.kind === 'siege' ? 'Under siege' : 'Being occupied'}</span>
          <span>{Math.floor((1 - view.siege.ticksRemaining / Math.max(1, view.siege.totalTicks)) * 100)}%</span>
        </div>
      ) : null}
    </div>
  );
}
