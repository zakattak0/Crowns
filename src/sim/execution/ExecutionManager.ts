import type { Execution, SimulationContext } from './Execution';

export class ExecutionManager {
  private queue: Execution[] = [];

  enqueue(execution: Execution): void {
    this.queue.push(execution);
  }

  flush(context: SimulationContext): void {
    for (const execution of this.queue) {
      execution.apply(context);
    }
    this.queue.length = 0;
  }
}
