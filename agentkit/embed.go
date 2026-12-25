// Package agentkit holds what makes Pi the agent: extensions that ask before
// they act, remember, and work on by themselves. It holds Mate too: the
// program that runs its duties (runner), and the extensions that keep each to
// what it may do (mate). They are pi-desktop's own (packages agent-kit,
// pi-isolation, pi-resources, mate-kit, mate-runner and some files of
// host-agent), with their imports of each other made relative; Pi and its Node
// load them as they are, in TypeScript. runner/src/serve.ts and what it alone
// uses are this app's.
package agentkit

import "embed"

//go:embed kit isolation resources host-agent mate runner
var Files embed.FS
