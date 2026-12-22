import { CliTool } from '../cli-tool';

export class FreelyCodexTool extends CliTool {
  readonly name = 'OpenAI Codex';
  readonly toolType = 'codex';
  readonly binary = 'codex';
  readonly command = 'run_codex';
}
