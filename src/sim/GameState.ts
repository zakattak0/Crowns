import { NEUTRAL, type PlayerId, type PlayerState } from './Game';
import { TileMap } from './TileMap';

const EMPTY_TILE_SET: ReadonlySet<number> = new Set();

export class GameState {
  readonly map: TileMap;
  readonly ownership: Int32Array;
  readonly players = new Map<PlayerId, PlayerState>();
  private readonly ownedTiles = new Map<PlayerId, Set<number>>();

  constructor(map: TileMap) {
    this.map = map;
    this.ownership = new Int32Array(map.width * map.height).fill(NEUTRAL);
  }

  addPlayer(player: PlayerState): void {
    this.players.set(player.id, player);
    this.setOwner(player.spawnTile, player.id);
  }

  ownerOf(tile: number): PlayerId {
    return this.ownership[tile];
  }

  /**
   * The single place tile ownership changes, so the ownership grid, the
   * per-player tile sets, and each player's `tileCount` can never drift
   * apart. Callers must never adjust `tileCount` themselves.
   */
  setOwner(tile: number, owner: PlayerId): void {
    const previousOwner = this.ownership[tile];
    if (previousOwner === owner) return;

    if (previousOwner !== NEUTRAL) {
      this.ownedTiles.get(previousOwner)?.delete(tile);
      const previous = this.players.get(previousOwner);
      if (previous) previous.tileCount = Math.max(0, previous.tileCount - 1);
    }

    this.ownership[tile] = owner;

    if (owner !== NEUTRAL) {
      let set = this.ownedTiles.get(owner);
      if (!set) {
        set = new Set();
        this.ownedTiles.set(owner, set);
      }
      set.add(tile);
      const next = this.players.get(owner);
      if (next) next.tileCount += 1;
    }
  }

  /** All tiles currently owned by a player -- kept incrementally, not scanned. */
  tilesOwnedBy(playerId: PlayerId): ReadonlySet<number> {
    return this.ownedTiles.get(playerId) ?? EMPTY_TILE_SET;
  }
}
