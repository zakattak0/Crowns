import { useState } from 'react';
import { useRealmStore } from '../state/realmStore';

const MAPS = [
  { id: 'europe-small', name: 'Europe', blurb: '276 counties across the crowded heart of Europe.', icon: '🏰' },
];

/** Where a reign begins: a map, a house name, and how many rivals. */
export function RealmMenu() {
  const startSetup = useRealmStore((s) => s.startSetup);
  const [mapId, setMapId] = useState('europe-small');
  const [kingdomName, setKingdomName] = useState('Your Realm');
  const [rivalCount, setRivalCount] = useState(6);

  return (
    <div className="home-screen">
      <div className="home-screen__panel">
        <header className="home-screen__header">
          <h1>Crowns</h1>
          <p>Take a county, raise a village, and make a kingdom of it.</p>
        </header>

        <section className="home-screen__section">
          <h2>Realm</h2>
          <input
            className="text-input"
            value={kingdomName}
            maxLength={24}
            onChange={(event) => setKingdomName(event.target.value)}
            aria-label="Your kingdom's name"
          />
        </section>

        <section className="home-screen__section">
          <h2>Map</h2>
          <div className="map-picker">
            {MAPS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`map-card${mapId === option.id ? ' map-card--selected' : ''}`}
                onClick={() => setMapId(option.id)}
              >
                <span className="map-card__icon">{option.icon}</span>
                <span className="map-card__name">{option.name}</span>
                <span className="map-card__blurb">{option.blurb}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="home-screen__section">
          <h2>
            Rival crowns <span className="home-screen__value">{rivalCount}</span>
          </h2>
          <input
            type="range"
            min={1}
            max={12}
            value={rivalCount}
            onChange={(event) => setRivalCount(Number(event.target.value))}
            className="slider"
            aria-label="Number of rival crowns"
          />
          <p className="home-screen__hint">
            Each rival settles, builds and campaigns by the same rules you do.
          </p>
        </section>

        <button
          type="button"
          className="primary-button"
          onClick={() => startSetup({ mapId, kingdomName: kingdomName.trim() || 'Your Realm', rivalCount })}
        >
          Begin your reign
        </button>
      </div>
    </div>
  );
}
