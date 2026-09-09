import { useState } from 'react';
import { DIFFICULTIES, DIFFICULTY_MODIFIERS, type Difficulty } from '../../sim/ai/Difficulty';
import { MAX_AI_COUNT, MAX_CITY_STATE_COUNT, useGameStore } from '../state/gameStore';

interface MapOption {
  id: string;
  name: string;
  blurb: string;
  icon: string;
}

const MAP_OPTIONS: MapOption[] = [
  { id: 'world', name: 'World', blurb: 'The whole globe. Long, sprawling campaigns.', icon: '🌍' },
  { id: 'europe', name: 'Europe', blurb: 'Dense borders, tight chokepoints, fast wars.', icon: '🏰' },
  {
    id: 'europe-small',
    name: 'Europe (Small)',
    blurb: 'The crowded heart of Europe. Short games, nowhere to hide.',
    icon: '🏛️',
  },
  { id: 'australia', name: 'Australia', blurb: 'One isolated continent. Good for learning.', icon: '🦘' },
];

export function HomeScreen() {
  const startSetup = useGameStore((s) => s.startSetup);
  const [mapId, setMapId] = useState('europe');
  const [aiCount, setAiCount] = useState(5);
  const [cityStateCount, setCityStateCount] = useState(7);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');

  return (
    <div className="home-screen">
      <div className="home-screen__panel">
        <header className="home-screen__header">
          <h1>World Conquest</h1>
          <p>Claim land, build an economy, and out-grow every rival nation.</p>
        </header>

        <section className="home-screen__section">
          <h2>Map</h2>
          <div className="map-picker">
            {MAP_OPTIONS.map((option) => (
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
            Rival nations <span className="home-screen__value">{aiCount}</span>
          </h2>
          <input
            type="range"
            min={1}
            max={MAX_AI_COUNT}
            value={aiCount}
            onChange={(e) => setAiCount(Number(e.target.value))}
            className="slider"
            aria-label="Number of rival nations"
          />
          <p className="home-screen__hint">Each rival gets a randomized personality — aggressive, economic, or opportunistic.</p>
        </section>

        <section className="home-screen__section">
          <h2>
            City states <span className="home-screen__value">{cityStateCount}</span>
          </h2>
          <input
            type="range"
            min={0}
            max={MAX_CITY_STATE_COUNT}
            value={cityStateCount}
            onChange={(e) => setCityStateCount(Number(e.target.value))}
            className="slider"
            aria-label="Number of city states"
          />
          <p className="home-screen__hint">
            Minor powers that settle a small region, barely build, and creep outward — obstacles between the real
            contenders. Set to 0 for a straight fight.
          </p>
        </section>

        <section className="home-screen__section">
          <h2>Difficulty</h2>
          <div className="difficulty-picker">
            {DIFFICULTIES.map((level) => (
              <button
                key={level}
                type="button"
                className={`difficulty-card${difficulty === level ? ' difficulty-card--selected' : ''}`}
                onClick={() => setDifficulty(level)}
              >
                <span className="difficulty-card__name">{DIFFICULTY_MODIFIERS[level].displayName}</span>
                <span className="difficulty-card__blurb">{DIFFICULTY_MODIFIERS[level].description}</span>
              </button>
            ))}
          </div>
        </section>

        <button type="button" className="primary-button" onClick={() => startSetup({ mapId, aiCount, cityStateCount, difficulty })}>
          Start Game
        </button>
      </div>
    </div>
  );
}
