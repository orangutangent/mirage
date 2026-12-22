import { CliTool } from '../cli-tool';
import type { LocalStorageTasksService, LocalStorageSessionsService, LocalStorageSessionsRepository } from '../storage-adapter';

export class FreelyClaudeTool extends CliTool {
  readonly name = 'Claude Code';
  readonly toolType = 'claude-code';
  readonly binary = 'claude';
  readonly command = 'run_claude';
  constructor(tasks: LocalStorageTasksService, _service: LocalStorageSessionsService, sessions: LocalStorageSessionsRepository) {
    super(tasks, sessions);
  }
}
