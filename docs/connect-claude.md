# Connect Claude Desktop or Claude Code

Your own Claude subscription does the writing; this app only gives Claude a few tools. It can read your accounts,
library, plans and due posts, and create or edit content drafts. It cannot approve, schedule, delete, mark as
posted or publish.

The app must be running. The desktop app needs nothing else; with `start-local.cmd`, Node 22 or newer must be installed
and the snippets below apply.

Settings in the app shows these two snippets with the path on your computer already filled in.

## Claude Code

    claude mcp add --scope user content-os -- node "/path/to/linkedin/scripts/mcp-server.mjs"

## Claude Desktop

Open Settings, Developer, Edit Config (`%APPDATA%\Claude\claude_desktop_config.json` on Windows), add this, then quit
Claude Desktop completely and open it again.

    {
      "mcpServers": {
        "content-os": {
          "command": "node",
          "args": ["/path/to/linkedin/scripts/mcp-server.mjs"]
        }
      }
    }

If the app uses a port other than 4600, set `COS_LOCAL_PORT` to the same number in the server's environment
(`"env": {"COS_LOCAL_PORT": "4601"}`).

With more than one brand, name it ("for the brand Acme"); without a name Claude works on the first brand.

Then ask, for example: "Draft three LinkedIn posts about our launch and save them to Content OS."
Reload the app to see the drafts in Library. Mark one ready to plan it.
