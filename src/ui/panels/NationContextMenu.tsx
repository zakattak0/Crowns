import { HUMAN_PLAYER_ID } from '../../render/GameSession';
import { Relation } from '../../sim/diplomacy/Diplomacy';
import { playerCommands } from '../state/commandBridge';
import { useGameStore } from '../state/gameStore';

const TICKS_PER_SECOND = 12;

/**
 * Right-click menu on a nation or a stretch of coast. Diplomacy and naval
 * invasions both want the right mouse button, so both live here rather than
 * one silently winning.
 */
export function NationContextMenu() {
  const menu = useGameStore((s) => s.contextMenu);
  const close = useGameStore((s) => s.closeContextMenu);
  const nations = useGameStore((s) => s.nations);
  const relations = useGameStore((s) => s.relations);
  const tradePacts = useGameStore((s) => s.tradePacts);
  const ownPorts = useGameStore((s) => s.playerStats.buildingCounts.port);
  const currentTick = useGameStore((s) => s.currentTick);

  if (!menu) return null;

  const target = menu.targetId === null ? undefined : nations[menu.targetId];
  const isSelf = menu.targetId === HUMAN_PLAYER_ID;
  const standing = menu.targetId === null ? undefined : relations[menu.targetId];
  const relation = standing?.relation ?? Relation.Neutral;

  const trading = menu.targetId !== null && tradePacts[menu.targetId] === true;

  const secondsLeft = standing ? Math.max(0, Math.round((standing.expiresAtTick - currentTick) / TICKS_PER_SECOND)) : 0;

  const act = (run: () => void) => {
    run();
    close();
  };

  const commands = playerCommands();

  return (
    <div
      className="context-menu"
      style={{ left: menu.screenX, top: menu.screenY }}
      onMouseLeave={close}
      role="menu"
    >
      <div className="context-menu__header">
        {target ? (
          <>
            <span className="context-menu__swatch" style={{ background: `#${target.color.toString(16).padStart(6, '0')}` }} />
            <span className="context-menu__name">{target.name}</span>
            <span className={`context-menu__relation context-menu__relation--${relation}`}>
              {relation === Relation.Neutral ? 'neutral' : relation}
              {relation === Relation.Truce || relation === Relation.Alliance ? ` · ${secondsLeft}s` : ''}
            </span>
            {trading ? <span className="context-menu__relation context-menu__relation--trade">trade</span> : null}
          </>
        ) : (
          <span className="context-menu__name">Unclaimed shore</span>
        )}
      </div>

      <button
        type="button"
        className="context-menu__item"
        onClick={() => act(() => commands?.navalInvasion(menu.tile))}
        disabled={isSelf || relation === Relation.Alliance || relation === Relation.Truce}
      >
        ⚓ Land troops here
        <span className="context-menu__hint">Sails from your nearest reachable coast</span>
      </button>

      {target && !isSelf ? (
        <>
          {relation === Relation.Alliance ? (
            <button
              type="button"
              className="context-menu__item context-menu__item--danger"
              onClick={() => act(() => commands?.diplomacy(menu.targetId!, 'break-alliance'))}
            >
              💔 Break alliance
              <span className="context-menu__hint">Returns you both to neutral</span>
            </button>
          ) : (
            <button
              type="button"
              className="context-menu__item"
              onClick={() => act(() => commands?.diplomacy(menu.targetId!, 'propose-alliance'))}
              disabled={relation === Relation.War}
            >
              🤝 Propose alliance
              <span className="context-menu__hint">
                {relation === Relation.War ? 'Make peace first' : 'Neither side may attack while it holds'}
              </span>
            </button>
          )}

          <button
            type="button"
            className="context-menu__item"
            onClick={() => act(() => commands?.diplomacy(menu.targetId!, 'sue-for-peace'))}
            disabled={relation === Relation.Truce || relation === Relation.Alliance}
          >
            🕊️ Sue for peace
            <span className="context-menu__hint">
              {relation === Relation.Truce ? 'A treaty already holds' : 'Binds you both for a few minutes'}
            </span>
          </button>

          {trading ? (
            <button
              type="button"
              className="context-menu__item context-menu__item--danger"
              onClick={() => act(() => commands?.diplomacy(menu.targetId!, 'break-trade-pact'))}
            >
              ⛔ End trade pact
              <span className="context-menu__hint">Stops shipping between your ports</span>
            </button>
          ) : (
            <button
              type="button"
              className="context-menu__item"
              onClick={() => act(() => commands?.diplomacy(menu.targetId!, 'propose-trade-pact'))}
              disabled={relation === Relation.War || ownPorts === 0}
            >
              🚢 Propose trade pact
              <span className="context-menu__hint">
                {relation === Relation.War
                  ? 'No trade while at war'
                  : ownPorts === 0
                    ? 'You need a port of your own first'
                    : 'Ships run between your ports, paying whoever receives them'}
              </span>
            </button>
          )}
        </>
      ) : null}

      <button type="button" className="context-menu__item context-menu__item--quiet" onClick={close}>
        Cancel
      </button>
    </div>
  );
}
