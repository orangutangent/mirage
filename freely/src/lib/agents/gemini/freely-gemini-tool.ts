import { CliTool } from '../cli-tool';

export class FreelyGeminiTool extends CliTool {
  readonly name = 'Google Gemini';
  readonly toolType = 'gemini';
  readonly binary = 'gemini';
  readonly command = 'run_gemini';
}
