# Design review — Compainy

## Overall assessment

The proposal has a compelling goal, a clear user experience, and a sensible preference for reusing existing tools. The editable routing table is a particularly good design choice because it makes agent selection predictable, inspectable, and easy to change.

**The biggest risk is that Compainy becomes a full agent orchestration framework despite its goal of remaining a small, simple meta-harness.** The proposal needs clearer boundaries around delegation, conversation ownership, and context transfer to prevent that from happening.

I would support a prototype after resolving those boundaries.

## What works well

- **A single entry point.** Users can describe an outcome without first deciding which agent should handle it.
- **Explicit routing.** An editable table keeps routing policy understandable and separate from execution.
- **User control.** Showing the selected agent and allowing overrides builds trust and makes routing mistakes manageable.
- **Reuse of existing tooling.** Letting established harnesses handle their own execution reduces duplicated functionality.
- **Attention to locality.** Keeping related work together is a worthwhile optimization for latency, cost, and continuity.

## Main concerns

### 1. Routing every subagent task may be impractical

**Priority — Critical**

The most consequential requirement is applying the same routing policy to every subagent task, including delegations across harnesses.

This assumes Compainy can observe and redirect delegation inside each registered harness. The proposal does not establish whether those capabilities are available or how Compainy handles harnesses that lack them.

Supporting this universally could require substantial harness-specific integration, undermining both extensibility and simplicity.

**Recommendation:** Limit the initial routing guarantee to tasks explicitly delegated through Compainy. Allow harness-native delegation to remain under the harness's control. Support deeper integration where a harness exposes suitable interfaces.

### 2. Conversation ownership is undefined

**Priority — Critical**

The proposal promises that results return to the original conversation and the user can keep working. It does not specify who owns that conversation.

This decision determines much of the architecture.

| Approach | Benefit | Cost |
|---|---|---|
| Compainy owns the conversation | Consistent experience across agents | Requires conversation and context management |
| A primary harness owns the conversation | Preserves familiar workflows and native capabilities | Requires a mechanism for external delegation |
| Each task runs independently | Simple execution model | Weak continuity between requests |

**Recommendation:** Let a primary harness own the conversation initially. Compainy can select that harness and provide a standardized way to request assistance from another agent.

This aligns most closely with the stated goal of minimizing new code.

### 3. Context transfer needs an explicit design

**Priority — High**

Getting help from another agent without manually relaying context is one of the central promises. It is also one of the least specified parts of the proposal.

An independent reviewer may need:

- The original task and acceptance criteria.
- The relevant changes and workspace location.
- Instructions for running tests.
- Known limitations and unresolved questions.

Forwarding the entire conversation could increase costs, expose unnecessary information, and bias the reviewer toward the implementer's conclusions.

**Recommendation:** Define a small, structured handoff containing the task, relevant context, workspace reference, constraints, and expected result. Prefer references to shared artifacts where possible.

For independent reviews, give the reviewer enough information to evaluate the work while preserving independent judgment.

### 4. Role routing and cache locality can conflict

**Priority — High**

The proposal calls for both role-based routing and keeping related work together. These objectives can produce different routing decisions.

Suppose an implementation agent has already investigated a complicated failure. A follow-up request asks for an explanation. Should Compainy switch to the agent assigned to explanations or preserve the existing session?

The current proposal offers no precedence rules.

**Recommendation:** Establish an explicit routing order.

1. Honor user overrides.
2. Enforce explicit requirements such as independent review.
3. Preserve the current session for related work when appropriate.
4. Use the role table for new tasks and delegations.
5. Fall back to a configured default when classification is uncertain.

This also reduces unnecessary classification and agent switching.

### 5. Benchmark-based voting adds complexity with uncertain value

**Priority — Medium**

Having registered agents research benchmarks and vote on responsibilities is interesting, but its reliability is unclear.

Potential problems include:

- Public benchmarks may poorly represent the user's actual work.
- Agents may favor themselves or their own model families.
- Different agents may rely on incompatible evidence.
- Results may overlook cost, latency, availability, and harness capabilities.
- Research and voting introduce additional maintenance and execution costs.

**Recommendation:** Start with a small default routing table and manual customization. Treat benchmark-based recommendations as an optional setup feature that can be added later.

If implemented, recommendations should include supporting evidence, uncertainty, and trade-offs. Applying changes should remain an explicit user decision.

### 6. Harness registration needs a capability contract

**Priority — High**

Adding a harness without rewriting the router is a strong success criterion. Achieving it requires a clear interface between the router and each harness.

A minimal adapter could expose the following capabilities.

| Capability | Purpose |
|---|---|
| Start | Launch an interactive session |
| Run | Execute a task and return a result |
| Resume | Continue an existing session, when supported |
| Cancel | Interrupt running work |
| Describe | Report supported features, models, and limitations |

Optional capabilities should be discoverable so that a basic command-line integration remains useful even when advanced features are unavailable.

Keep harness-specific commands, output parsing, and session handling inside adapters.

### 7. Failure handling and permissions are missing

**Priority — High**

The proposal describes the successful path but leaves several ordinary failure scenarios unresolved.

- The selected agent is unavailable or rate-limited.
- A delegated task times out.
- Two agents attempt to modify the same files.
- A reviewer requests permission to change code.
- Agents repeatedly delegate work to one another.
- A delegated agent requires an interactive approval.

These cases affect both reliability and user trust.

**Recommendation:** Establish simple execution rules early.

- Default independent reviews to read-only access.
- Serialize workspace modifications unless isolation is explicitly supported.
- Bound delegation depth and execution time.
- Preserve existing approval requirements.
- Make failures and fallback decisions visible to the user.
- Avoid silently retrying tasks that may have partially modified the workspace.

## Suggested architecture

A small architecture could consist of four components.

```text
                User
                  │
            Compainy CLI
                  │
          Routing policy
                  │
          Harness adapters
           ┌──────┼──────┐
           │      │      │
        Claude  Codex   Other
         Code
```

| Component | Responsibility |
|---|---|
| CLI | Accept requests, display selections, handle overrides |
| Router | Classify tasks, apply routing rules, select targets |
| Adapter | Translate standard operations into harness-specific commands |
| Handoff | Transfer task context and return delegated results |

The primary harness would retain ownership of its native conversation, tool execution, and session state.

Compainy would need only enough state to associate active sessions, delegated tasks, and their results.

## Recommended MVP

The example in the proposal is an excellent first end-to-end acceptance test.

> Fix the intermittent test failure and have someone review the fix.

A first version should demonstrate that:

1. The user starts Compainy with the request.
2. Compainy selects an implementation agent using the routing table.
3. The implementation agent investigates and fixes the failure.
4. An independent reviewer receives the original requirements and resulting changes.
5. The review returns to the primary conversation.
6. The user can continue working in that conversation.

### Include in the first version

- Configuration-based harness registration.
- Two working harness integrations.
- A small, editable role table.
- A default agent and explicit overrides.
- Basic task classification.
- Explicit cross-harness delegation.
- Structured context handoff.
- Visible execution status and failure reporting.

### Defer until the core workflow is proven

- Automatic interception of native subagent calls.
- Benchmark research and agent voting.
- Dynamic routing optimization.
- Recursive delegation.
- Concurrent workspace modification.
- Sophisticated cache and cost optimization.

## Strengthen the success criteria

The existing criteria describe desirable outcomes but are difficult to evaluate objectively. I would add measurable acceptance criteria.

| Goal | Suggested acceptance criterion |
|---|---|
| Extensibility | Add a third harness without changing router code |
| Familiarity | Preserve the primary harness's normal interactive workflow |
| Continuity | Complete a delegated review without manual context copying |
| Predictability | Explain every routing decision and honor explicit overrides |
| Efficiency | Avoid additional model calls for explicitly routed requests |
| Reliability | Recover from an unavailable reviewer without losing the primary session |
| Simplicity | Keep harness-specific logic confined to adapters |
| Independence | Ensure a requested independent review uses a distinct execution context |

Cost and latency should also be measured against running the same workflow directly with the underlying harnesses.

## Questions to resolve before implementation

1. Who owns the interactive conversation?
2. How does a running agent request a delegation through Compainy?
3. What minimum capabilities must a registered harness provide?
4. What information crosses harness boundaries?
5. What qualifies as an independent review — a separate session, a different model, or a different harness?
6. How are permissions and workspace modifications coordinated?
7. When does session continuity take precedence over role-based routing?

## Verdict

**Proceed with a narrowly scoped prototype.**

The strongest version of Compainy is a thin routing and delegation layer that preserves the strengths of existing harnesses. Its primary value is making collaboration between agents feel like a natural extension of one conversation.

The proposal should make that architectural boundary explicit. Prove that two existing harnesses can complete a useful, continuous implementation-and-review workflow with minimal integration code before investing in more sophisticated agent selection or orchestration.
