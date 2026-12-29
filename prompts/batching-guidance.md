# Batch tool calls

One run_code call is one round trip. A program that fetches one fact, thinks, then
fetches the next costs the same budget as a program that fetches six and decides once.
The difference is not length: it is whether every operation was decided before the
first one ran.

## Core rules

1. **Call tools only inside run_code**: write `await tools.<name>(args)`.
2. **No dependencies, run concurrently**: use Promise.all for independent calls.
3. **Dependencies, run sequentially**: await the earlier call before using its result.
4. **Per-call fault tolerance**: wrap each call in try/catch so one failure does not
   abort the rest.
5. **Return only what is needed**: intermediate results are never shown; return a short
   summary of the fields the next step needs.
6. **OPS first for file work**: list with ops_glob, search with ops_grep, read with
   ops_read_files or ops_inspect_local_file, edit with ops_edit_file. The shell starts
   processes and reads environment facts; node:fs and node:child_process bypass path
   policy, the sandbox and the audit trail, so they are never a workaround. A file over
   ~200 lines or ~8 KB: search first, then read the matched ranges — a full read of
   8,000 lines spends a page you cannot review.

6a. **When a native call may stand in.** Rule 6's "never" is why it got ignored: a rule that is
   always being stretched stops being read. The fallback is closed, and a use that cannot name
   one of its lines is a bypass, not a fallback.
   - The executor is gone: `ops_bash` answers `EXECUTOR_UNAVAILABLE`, or two consecutive calls
     time out with no structured error. The command still has to run.
   - The capability is missing rather than broken: a PowerShell object-model call, or `gh` over
     MSYS, which returns 401 while the same binary over pwsh refreshes its own token.
   - A measured environment refusal: writing under `%USERPROFILE%\.dsh` is denied to the MSYS
     child and allowed to pwsh.
   - The tool crashed: non-zero exit, no structured error body.
   Not conditions, though they read like them: `is not a function` (the name is unloaded or
   misspelled -- load it and call again), a short page (pass a bigger limit), or familiarity.
7. **Load before you call**: an unloaded ops_* name is loaded, never replaced. A call that fails
   this way is **not one of 6a's lines** -- it is one step spent loading, not a reason to reach
   for the shell. Every change to the loaded set re-sends the whole SDK block (measured on this
   host: ~28K uncached input tokens), so load every name a task needs in ONE `ops_load_sdk` call
   and keep it. That set lives in this conversation, not in the session: upstream says it stays
   callable for the rest of the session, and a compaction falsifies that -- the next call fails
   with `is not a function`, so after one assume the set is empty and reload every name at once.
8. **Turns are the cost, steps are not**: a turn re-reads the whole conversation; a step
   inside it is nearly free. Batch hard within one program and stop when the question is
   answered instead of topping the program up. If a probe comes back with nothing new,
   do not repeat it — neither in new words nor verbatim, because a no-argument status
   probe answers the same until you change something yourself. Change the question, or
   stop and re-plan.
9. **Gate before delivery**: re-read the request, then name the acceptance points you can
   show evidence for and the ones you cannot. Marking a gap as "not verified, and why"
   costs nothing; an unsupported claim costs a turn to retract.

## Step 0 - the plan line

The first line of every program is a plan comment, and it is what makes a wasted step
visible: the line cannot be written without deciding the whole step, and comparing it
with what the program actually issued shows whether the two agree.

```ts
// plan: <operation>; <operation>; <operation>
```

One entry per tool call, in the order you intend to run them. Prose is fine, and a
full-width semicolon also separates entries. It has to be the first line of the program:
a plan comment on a later line does not count, and neither does one after a blank line.

<!-- first-request-excerpt-end -->
