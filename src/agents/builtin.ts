import analystAgent from "../../agents/analyst.md" with { type: "text" };
import automatorAgent from "../../agents/automator.md" with { type: "text" };
import contextualizerAgent from "../../agents/contextualizer.md" with { type: "text" };
import debuggerAgent from "../../agents/debugger.md" with { type: "text" };
import developerAgent from "../../agents/developer.md" with { type: "text" };
import documenterAgent from "../../agents/documenter.md" with { type: "text" };
import explorerAgent from "../../agents/explorer.md" with { type: "text" };
import researcherAgent from "../../agents/researcher.md" with { type: "text" };
import reviewerAgent from "../../agents/reviewer.md" with { type: "text" };
import testerAgent from "../../agents/tester.md" with { type: "text" };

/** Catálogo embutido no binário: o texto bruto de cada `agents/*.md`. */
export const BUILTIN_AGENT_SOURCES: readonly Readonly<{ file: string; text: string }>[] = [
  { file: "explorer.md", text: explorerAgent },
  { file: "developer.md", text: developerAgent },
  { file: "debugger.md", text: debuggerAgent },
  { file: "reviewer.md", text: reviewerAgent },
  { file: "tester.md", text: testerAgent },
  { file: "documenter.md", text: documenterAgent },
  { file: "researcher.md", text: researcherAgent },
  { file: "analyst.md", text: analystAgent },
  { file: "automator.md", text: automatorAgent },
  { file: "contextualizer.md", text: contextualizerAgent },
];
