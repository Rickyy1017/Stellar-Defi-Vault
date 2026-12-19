import { writeFileSync } from "node:fs";

interface EpicNode {
  id: string;
  theme: string;
  dependsOn: string[];
  foundation?: boolean;
}

const EPICS: EpicNode[] = [
  { id: "Accounting", theme: "Accounting core (foundation)", dependsOn: [], foundation: true },
  { id: "Positions", theme: "Positions and locks", dependsOn: ["Accounting"] },
  { id: "Rewards", theme: "Rewards & emission caps (#791)", dependsOn: ["Accounting", "Positions"] },
  { id: "Governance", theme: "Governance & timelocks", dependsOn: ["Accounting"] },
  { id: "Strategies", theme: "Strategies & yield routing", dependsOn: ["Accounting", "Positions"] },
  { id: "Security", theme: "Security hardening (#917)", dependsOn: ["Accounting", "Governance"] },
  { id: "Tooling", theme: "Tooling & roadmap (#1031)", dependsOn: ["Accounting"] },
  { id: "Docs", theme: "Docs & specs (#820)", dependsOn: ["Accounting", "Rewards"] },
];

export function renderMermaidRoadmap(epics: EpicNode[]): string {
  const lines = ["```mermaid", "flowchart TD"];
  for (const epic of epics) {
    lines.push(`  ${epic.id}["${epic.theme}"]`);
  }
  for (const epic of epics) {
    for (const dep of epic.dependsOn) {
      lines.push(`  ${dep} --> ${epic.id}`);
    }
  }
  lines.push("```");
  return lines.join("\n");
}

if (process.argv[1]?.endsWith("build-roadmap.ts")) {
  const md = `# Backlog Roadmap & Dependency Map\n\n${renderMermaidRoadmap(EPICS)}\n`;
  writeFileSync("docs/ROADMAP.md", md, "utf8");
}
