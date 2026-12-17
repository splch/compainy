# Compainy · proposal for review

Compainy is a terminal meta-harness for existing agent tools such as Claude Code, Codex, Antigravity (agy) and Pi. Its goal is to let someone work naturally from one command, using the strengths of the agents they already have. Reuse existing tooling wherever possible and keep the amount of new code as small and simple as possible.

## User experience

Register a harness or agent with a command or a configuration entry. Start Compainy interactively or give it a task on the command line. Describe the desired outcome in ordinary language. The user can see which agent was chosen and override the choice.

For example, “Fix the intermittent test failure and have someone review the fix” should reach an agent suited to making the change. The independent review should reach an agent suited to reviewing it. The user gets the result in the original conversation and can keep working.

## Routing

Maintain one editable table mapping each role to a harness and agent or model. Classify the initial task cheaply and use its role to look up the target. Apply the same routing to every subagent task, including delegations across harnesses. Keep related work together to encourage cache reuse, control cost and keep the interaction fast.

## Choosing responsibilities

A setup or refresh operation can ask the registered agents to research relevant public benchmark results and vote on the division of responsibilities. Use the results to propose the routing table. The user can inspect and change it.

## Success criteria

The user can add another harness without rewriting the router, work with familiar tools, and get help from a different agent without manually relaying context. The design should make common requests inexpensive and keep ongoing development and maintenance small.
