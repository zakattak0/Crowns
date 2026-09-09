import { useGameStore } from "../state/gameStore";

interface StatProps {
  icon: string;
  label: string;
  value: string;
}

function Stat({ icon, label, value }: StatProps) {
  return (
    <div className="stat" title={label}>
      <span className="stat__icon">{icon}</span>
      <span className="stat__value">{value}</span>
    </div>
  );
}

export function ResourceBar() {
  const {
    troops,
    workers,
    population,
    maxPopulation,
    tileCount,
    gold,
    food,
    supplies,
    buildingCounts,
    railLinks,
  } = useGameStore((s) => s.playerStats);

  const fill = maxPopulation > 0 ? Math.min(1, population / maxPopulation) : 0;

  return (
    <div className="resource-bar">
      <Stat
        icon="⚔️"
        label="Troops — your army"
        value={Math.floor(troops).toLocaleString()}
      />
      <Stat
        icon="👷"
        label="Workers — generate gold"
        value={Math.floor(workers).toLocaleString()}
      />
      <div
        className="stat stat--pop"
        title="Population vs. cap (raise the cap by taking more land)"
      >
        <span className="stat__icon">👥</span>
        <span className="stat__value">
          {Math.floor(population).toLocaleString()}
          <span className="stat__max">
            /{Math.floor(maxPopulation).toLocaleString()}
          </span>
        </span>
        <span className="pop-meter">
          <span
            className="pop-meter__fill"
            style={{ width: `${fill * 100}%` }}
          />
        </span>
      </div>
      <Stat
        icon="🗺️"
        label="Territory (tiles)"
        value={tileCount.toLocaleString()}
      />
      <Stat
        icon="🏙️"
        label="Cities"
        value={buildingCounts.city.toLocaleString()}
      />
      <Stat icon="🛤️" label="Rail" value={railLinks.toLocaleString()} />
      <Stat icon="🪙" label="Gold" value={Math.floor(gold).toLocaleString()} />
      <Stat
        icon="🌾"
        label="Food — feeds your population"
        value={Math.floor(food).toLocaleString()}
      />
      <Stat
        icon="📦"
        label="Supplies — keeps troops in the field"
        value={Math.floor(supplies).toLocaleString()}
      />
    </div>
  );
}
