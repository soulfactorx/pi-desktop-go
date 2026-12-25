// Package agentkit holds what makes Pi the agent: extensions that ask before
// they act, remember, and work on by themselves. They are pi-desktop's own
// (packages agent-kit, pi-isolation, pi-resources and two files of host-agent), with their imports of
// each other made relative; Pi loads them as they are, in TypeScript.
package agentkit

import "embed"

//go:embed kit isolation resources host-agent
var Files embed.FS
