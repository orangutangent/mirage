import { CliTool } from '../cli-tool';

export class FreelyCursorTool extends CliTool {
  readonly name = 'Cursor';
  readonly toolType = 'cursor-agent';
  readonly binary = 'cursor-agent';
  readonly command = 'run_cursor';
}
