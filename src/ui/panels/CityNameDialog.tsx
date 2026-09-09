import { useEffect, useState } from 'react';
import { MAX_CITY_NAME_LENGTH } from '../../sim/execution/executions/RenameCityExecution';
import { playerCommands } from '../state/commandBridge';
import { useGameStore } from '../state/gameStore';

/** Opens when you found a city, so naming it is part of building it. */
export function CityNameDialog() {
  const prompt = useGameStore((s) => s.cityNamePrompt);
  const close = useGameStore((s) => s.closeCityNamePrompt);
  const [name, setName] = useState('');

  useEffect(() => {
    setName(prompt?.currentName ?? '');
  }, [prompt]);

  if (!prompt) return null;

  const commit = () => {
    const trimmed = name.trim();
    if (trimmed.length > 0 && trimmed !== prompt.currentName) {
      playerCommands()?.renameCity(prompt.tile, trimmed);
    }
    close();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal modal--compact">
        <h2 className="modal__title modal__title--small">🏙️ Name your city</h2>
        <input
          className="text-input"
          value={name}
          autoFocus
          maxLength={MAX_CITY_NAME_LENGTH}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') close();
          }}
        />
        <div className="modal__actions">
          <button type="button" className="secondary-button" onClick={close}>
            Keep default
          </button>
          <button type="button" className="primary-button" onClick={commit}>
            Name it
          </button>
        </div>
      </div>
    </div>
  );
}
