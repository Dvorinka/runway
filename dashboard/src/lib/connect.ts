// Copy-paste MCP client configs for the Connect page. Tokens shown here are
// the one-time value just minted in the browser; never commit them.

export type McpClient = "claude" | "codex" | "cursor" | "opencode" | "vscode";

export const MCP_CLIENTS: { id: McpClient; label: string; file: string }[] = [
  { id: "claude", label: "Claude Code", file: ".mcp.json" },
  { id: "codex", label: "Codex", file: "~/.codex/config.toml" },
  { id: "cursor", label: "Cursor", file: ".cursor/mcp.json" },
  { id: "opencode", label: "OpenCode", file: "opencode.json" },
  { id: "vscode", label: "VS Code", file: ".vscode/mcp.json" },
];

export function mcpConfig(client: McpClient, server: string, token: string): { file: string; code: string } {
  const base = server.replace(/\/+$/, "");
  const env = { RUNWAY_SERVER: base, RUNWAY_TOKEN: token };
  switch (client) {
    case "claude":
    case "cursor":
      return {
        file: client === "claude" ? ".mcp.json" : ".cursor/mcp.json",
        code: JSON.stringify(
          {
            mcpServers: {
              runway: { command: "runway", args: ["mcp", "serve"], env },
            },
          },
          null,
          2,
        ),
      };
    case "vscode":
      return {
        file: ".vscode/mcp.json",
        code: JSON.stringify(
          {
            servers: {
              runway: {
                type: "stdio",
                command: "runway",
                args: ["mcp", "serve"],
                env,
              },
            },
          },
          null,
          2,
        ),
      };
    case "opencode":
      return {
        file: "opencode.json",
        code: JSON.stringify(
          {
            mcp: {
              runway: {
                type: "local",
                command: ["runway", "mcp", "serve"],
                enabled: true,
                environment: env,
              },
            },
          },
          null,
          2,
        ),
      };
    case "codex": {
      const q = (s: string) => JSON.stringify(s);
      return {
        file: "~/.codex/config.toml",
        code: [
          "[mcp_servers.runway]",
          'command = "runway"',
          'args = ["mcp", "serve"]',
          `env = { RUNWAY_SERVER = ${q(base)}, RUNWAY_TOKEN = ${q(token)} }`,
          "",
        ].join("\n"),
      };
    }
  }
}

export const TOKEN_PLACEHOLDER = "<your ak_ token>";
