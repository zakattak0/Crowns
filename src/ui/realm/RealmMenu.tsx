import { useState } from 'react';
import { useRealmStore } from '../state/realmStore';
import { BANNER_COLORS, MAP_FAMILIES, RIVALS_BY_SIZE, type MapSize } from './realmMaps';

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/**
 * Where a reign begins, in two steps: first the map and how big a board to
 * play it on, then the realm itself — its name, its banner, and how many
 * rival crowns share the map (the size sets the range).
 */
export function RealmMenu() {
  const startSetup = useRealmStore((s) => s.startSetup);
  const [step, setStep] = useState<'map' | 'realm'>('map');
  const [familyId, setFamilyId] = useState(MAP_FAMILIES[0].id);
  const [size, setSize] = useState<MapSize>('normal');
  const [kingdomName, setKingdomName] = useState('Your Realm');
  const [color, setColor] = useState(BANNER_COLORS[0].color);
  const [rivalCount, setRivalCount] = useState(RIVALS_BY_SIZE.normal.default);

  const family = MAP_FAMILIES.find((f) => f.id === familyId) ?? MAP_FAMILIES[0];
  const chosen = family.sizes.find((s) => s.size === size) ?? family.sizes[1];
  const rivals = RIVALS_BY_SIZE[size];

  const pickSize = (next: MapSize) => {
    setSize(next);
    // A different size makes room for a different number of rivals.
    setRivalCount(RIVALS_BY_SIZE[next].default);
  };

  return (
    <div className="home-screen">
      <div className="home-screen__panel">
        <header className="home-screen__header">
          <h1>Crowns</h1>
          <p>Take a county, raise a village, and make a kingdom of it.</p>
        </header>

        {step === 'map' ? (
          <>
            <section className="home-screen__section">
              <h2 className="home-screen__step">Choose a map</h2>
              <div className="map-picker" role="radiogroup" aria-label="Map">
                {MAP_FAMILIES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={familyId === option.id}
                    className={`map-card${familyId === option.id ? ' map-card--selected' : ''}`}
                    onClick={() => setFamilyId(option.id)}
                  >
                    <span className="map-card__name">{option.name}</span>
                    <span className="map-card__blurb">{option.blurb}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="home-screen__section">
              <h2>Size</h2>
              <div className="size-picker" role="radiogroup" aria-label="Map size">
                {family.sizes.map((option) => (
                  <button
                    key={option.size}
                    type="button"
                    role="radio"
                    aria-checked={size === option.size}
                    className={`size-option${size === option.size ? ' size-option--selected' : ''}`}
                    onClick={() => pickSize(option.size)}
                  >
                    <span className="size-option__name">{option.label}</span>
                    <span className="size-option__detail">{option.counties} counties</span>
                    <span className="size-option__detail">
                      {RIVALS_BY_SIZE[option.size].min}–{RIVALS_BY_SIZE[option.size].max} rivals
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <button type="button" className="primary-button" onClick={() => setStep('realm')}>
              Next: your realm
            </button>
          </>
        ) : (
          <>
            <section className="home-screen__section">
              <h2 className="home-screen__step">Your realm</h2>
              <p className="home-screen__hint home-screen__chosen">
                {family.name}, {chosen.label.toLowerCase()} · {chosen.counties} counties
              </p>
            </section>

            <section className="home-screen__section">
              <h2>Name</h2>
              <input
                className="text-input"
                value={kingdomName}
                maxLength={24}
                onChange={(event) => setKingdomName(event.target.value)}
                aria-label="Your realm's name"
              />
            </section>

            <section className="home-screen__section">
              <h2>Banner</h2>
              <div className="banner-picker" role="radiogroup" aria-label="Banner colour">
                {BANNER_COLORS.map((banner) => (
                  <button
                    key={banner.color}
                    type="button"
                    role="radio"
                    aria-checked={color === banner.color}
                    aria-label={banner.name}
                    title={banner.name}
                    className={`banner-swatch${color === banner.color ? ' banner-swatch--selected' : ''}`}
                    style={{ background: hex(banner.color) }}
                    onClick={() => setColor(banner.color)}
                  />
                ))}
              </div>
              <div className="banner-preview" style={{ borderColor: hex(color) }}>
                <span className="banner-preview__flag" style={{ background: hex(color) }} aria-hidden="true" />
                <span className="banner-preview__name">{kingdomName.trim() || 'Your Realm'}</span>
              </div>
            </section>

            <section className="home-screen__section">
              <h2>
                Rival crowns <span className="home-screen__value">{rivalCount}</span>
              </h2>
              <input
                type="range"
                min={rivals.min}
                max={rivals.max}
                value={rivalCount}
                onChange={(event) => setRivalCount(Number(event.target.value))}
                className="slider"
                aria-label="Number of rival crowns"
              />
              <p className="home-screen__hint">
                A {chosen.label.toLowerCase()} map has room for {rivals.min} to {rivals.max}. Each settles, builds and
                campaigns by the same rules you do.
              </p>
            </section>

            <div className="home-screen__actions">
              <button type="button" className="secondary-button" onClick={() => setStep('map')}>
                Back
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() =>
                  startSetup({ mapId: chosen.mapId, kingdomName: kingdomName.trim() || 'Your Realm', color, rivalCount })
                }
              >
                Begin your reign
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
