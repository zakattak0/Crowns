import { useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { ERA_DISPLAY_NAME, eraComplete, findTech, techsOf } from '../../sim/realm/Technology';
import { useRealmStore } from '../state/realmStore';

/**
 * The tech race, one era at a time. A chip in the corner names where the
 * crown stands and what it's working toward; clicking it opens the choices
 * for the current era. There is nothing to see from an era already finished
 * or one not reached yet — only the one era a crown is actually living in.
 */
export function TechPanel() {
  const [open, setOpen] = useState(false);
  const stats = useRealmStore((s) => s.stats);
  const order = useRealmStore((s) => s.order);

  const era = stats.era;
  const techs = techsOf(era);
  const researched = new Set(stats.researchedTechs);
  const current = stats.currentResearch ? findTech(stats.currentResearch) : undefined;
  const progress = current ? Math.min(1, stats.research / current.cost) : 0;

  return (
    <div className="tech-panel">
      <button type="button" className="tech-panel__chip" onClick={() => setOpen((v) => !v)}>
        🔬 {ERA_DISPLAY_NAME[era]}
        {current ? ` · ${current.name} ${Math.round(progress * 100)}%` : ' · choose research'}
      </button>

      {open ? (
        <div className="tech-panel__list">
          {techs.map((tech) => {
            const done = researched.has(tech.id);
            const active = stats.currentResearch === tech.id;
            return (
              <button
                key={tech.id}
                type="button"
                className={`tech-entry${done ? ' tech-entry--done' : ''}${active ? ' tech-entry--active' : ''}`}
                disabled={done}
                title={tech.description}
                onClick={() => order({ order: 'select-research', playerId: PLAYER_ID, techId: tech.id })}
              >
                <span className="tech-entry__row">
                  <span className="tech-entry__name">{tech.name}</span>
                  <span className="tech-entry__cost">
                    {done ? 'Researched' : active ? `${Math.round(progress * 100)}%` : `${tech.cost} research`}
                  </span>
                </span>
                <span className="tech-entry__desc">{tech.description}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A crown that never picks a research target still gathers Research each
 * turn, but it goes nowhere — no tech ever finishes. This sits right above
 * the End Turn button so ending a turn "blind" is a choice, not an accident.
 */
export function ResearchWarning() {
  const stats = useRealmStore((s) => s.stats);
  const researched = new Set(stats.researchedTechs);
  const eraDone = eraComplete(stats.era, researched);
  if (stats.currentResearch || eraDone) return null;

  return (
    <div className="research-warning" role="alert">
      🔬 No research selected — pick one from the tech chip above, or it goes to waste.
    </div>
  );
}
