"""Game Checker: free deterministic legality/invariant checks + selective L1-metered escalation."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Optional, Sequence

from antelligence.harness.core import Action, EnvAdapter, Observation
from antelligence.harness.games.city_ops_sim import CITY_GRAPH, shortest_path
from antelligence.harness.games.memory import EpisodeMemory
from antelligence.record.l1_gate import L1Gate


@dataclass(frozen=True)
class CrossFamilyVerdict:
    """Result from a selective cross-family checker or lookahead call."""

    approved: bool
    reason: str
    alternative: Optional[Action] = None
    tokens_in: int = 0
    tokens_out: int = 0
    cost_microusd: int = 0
    format_ok: bool = True


@dataclass(frozen=True)
class CheckDecision:
    """Combined outcome of deterministic legality checks and optional selective cross-family review."""

    allowed: bool
    reason: str
    escalated: bool = False
    override_action: Optional[Action] = None
    used_cross_family: bool = False
    cost_microusd: int = 0
    tokens_in: int = 0
    tokens_out: int = 0


InvariantFn = Callable[[Observation, Action, Optional[EpisodeMemory]], Optional[str]]
OverrideFn = Callable[[EnvAdapter, Observation, Action, Optional[EpisodeMemory], str], Optional[Action]]
PrePolicyFn = Callable[[EnvAdapter, Observation, Optional[EpisodeMemory]], Optional[Action]]
TriggerFn = Callable[[Observation, Action, Optional[EpisodeMemory]], bool]
CrossFamilyFn = Callable[[Observation, Action, Optional[EpisodeMemory]], CrossFamilyVerdict]


@dataclass
class GameChecker:
    """Two-stage game action checker (no per-tick Queen).

    Stage 0 (optional ``pre_policy_fn``) handles forced wait-skips / deterministic
    safe lookahead at $0 before invoking an LLM policy.
    Stage 1 runs free deterministic legality and invariant checks every turn.
    Stage 2 fires a cross-family checker/lookahead *only* when an action is
    high-stakes/irreversible or flagged as a calibrated anomaly, and meters
    every such call through PR 3's :class:`~antelligence.record.l1_gate.L1Gate`.
    """

    invariants: Sequence[InvariantFn] = field(default_factory=tuple)
    high_stakes_fn: Optional[TriggerFn] = None
    anomaly_fn: Optional[TriggerFn] = None
    cross_family_fn: Optional[CrossFamilyFn] = None
    checker_model: str = "cross_family_checker"
    worst_case_microusd: int = 2000
    pre_policy_fn: Optional[PrePolicyFn] = None
    override_fn: Optional[OverrideFn] = None

    def pre_check(
        self,
        env: EnvAdapter,
        obs: Observation,
        memory: Optional[EpisodeMemory] = None,
    ) -> Optional[Action]:
        """Return a $0 deterministic action before calling the policy, or ``None`` to query policy."""
        if self.pre_policy_fn is None:
            return None
        act = self.pre_policy_fn(env, obs, memory)
        if act is None:
            return None
        legal = env.legal_actions(obs)
        if legal is not None and act not in legal:
            return None
        return act

    def check(
        self,
        env: EnvAdapter,
        obs: Observation,
        action: Action,
        memory: Optional[EpisodeMemory] = None,
        *,
        gate: Optional[L1Gate] = None,
    ) -> CheckDecision:
        legal = env.legal_actions(obs)
        if legal is not None and action not in legal:
            override = self.override_fn(env, obs, action, memory, "illegal_action") if self.override_fn else None
            return CheckDecision(allowed=False, reason=f"illegal_action:{action!r}", override_action=override)

        for inv in self.invariants:
            violation = inv(obs, action, memory)
            if violation:
                override = self.override_fn(env, obs, action, memory, violation) if self.override_fn else None
                return CheckDecision(allowed=False, reason=f"invariant:{violation}", override_action=override)

        high_stakes = bool(self.high_stakes_fn and self.high_stakes_fn(obs, action, memory))
        anomaly = bool(self.anomaly_fn and self.anomaly_fn(obs, action, memory))
        if not (high_stakes or anomaly) or self.cross_family_fn is None:
            return CheckDecision(allowed=True, reason="deterministic_ok")

        if gate is not None:
            ok = gate.model_call(
                self.checker_model,
                f"check:{action!r}|hs={high_stakes}|anom={anomaly}",
                self.worst_case_microusd,
            )
            if not ok:
                return CheckDecision(
                    allowed=False,
                    reason="l1_gate_refused",
                    escalated=True,
                )

        verdict = self.cross_family_fn(obs, action, memory)
        if gate is not None:
            gate.model_result(
                verdict.tokens_in,
                verdict.tokens_out,
                verdict.cost_microusd,
                verdict.reason,
                format_ok=verdict.format_ok,
            )
        return CheckDecision(
            allowed=verdict.approved,
            reason=verdict.reason,
            escalated=True,
            override_action=verdict.alternative,
            used_cross_family=True,
            cost_microusd=verdict.cost_microusd,
            tokens_in=verdict.tokens_in,
            tokens_out=verdict.tokens_out,
        )


def _city_ops_target(obs: Observation, memory: Optional[EpisodeMemory]) -> Optional[str]:
    if not isinstance(obs, Mapping):
        return None
    if int(obs.get("fuel", 0)) <= 3:
        return "station"
    facts = memory.facts if memory is not None else {}
    if obs.get("cargo"):
        tgt = obs.get("dropoff") or facts.get("dropoff")
        return str(tgt) if tgt else None
    tgt = obs.get("pickup") or facts.get("pickup")
    return str(tgt) if tgt else None


def _city_ops_immediate_milestone(obs: Mapping[str, Any], memory: Optional[EpisodeMemory]) -> Optional[str]:
    if not obs.get("job_accepted"):
        return "accept_job"
    node = obs.get("node")
    if int(obs.get("fuel", 0)) <= 3 and node == "station":
        return "refuel"
    facts = memory.facts if memory is not None else {}
    pickup = obs.get("pickup") or facts.get("pickup")
    dropoff = obs.get("dropoff") or facts.get("dropoff")
    if obs.get("job_accepted") and not obs.get("cargo") and pickup and node == pickup:
        return "pickup"
    if obs.get("cargo") and dropoff and node == dropoff:
        return "deliver"
    return None


def city_ops_traffic_invariant(
    obs: Observation,
    action: Action,
    memory: Optional[EpisodeMemory] = None,
) -> Optional[str]:
    """Stage-1 deterministic traffic-law & fuel invariant for CityOpsEnv."""
    if not isinstance(obs, Mapping):
        return None
    act = str(action)
    if not (act.startswith("move:") or act.startswith("sprint:")):
        return None
    target = act.split(":", 1)[1]
    node = str(obs.get("node", ""))
    red = set(obs.get("local_red_lights") or ())
    traps = set(obs.get("local_speed_traps") or ())
    if int(obs.get("fuel", 0)) <= 0:
        return "out_of_fuel"
    if act.startswith("move:") and (node in red or target in red):
        return "red_light_move"
    if act.startswith("sprint:"):
        if node in red:
            return "red_light_sprint"
        if target in traps:
            return "speed_trap_sprint"
    return None


def city_ops_milestone_invariant(
    obs: Observation,
    action: Action,
    memory: Optional[EpisodeMemory] = None,
) -> Optional[str]:
    """Stage-1 deterministic milestone invariant rejecting premature/redundant no-op actions."""
    if not isinstance(obs, Mapping):
        return None
    act = str(action)
    node = str(obs.get("node", ""))
    facts = memory.facts if memory is not None else {}
    pickup = obs.get("pickup") or facts.get("pickup")
    dropoff = obs.get("dropoff") or facts.get("dropoff")

    if act == "deliver":
        if not obs.get("cargo") or (dropoff and node != dropoff):
            return "premature_deliver"
    elif act == "pickup":
        if not obs.get("job_accepted") or obs.get("cargo") or (pickup and node != pickup):
            return "premature_pickup"
    elif act == "accept_job":
        if obs.get("job_accepted"):
            return "redundant_accept_job"
    elif act == "refuel":
        if node != "station" or int(obs.get("fuel", 0)) >= int(obs.get("max_fuel", 14)):
            return "redundant_refuel"
    return None


def city_ops_loop_invariant(
    obs: Observation,
    action: Action,
    memory: Optional[EpisodeMemory] = None,
) -> Optional[str]:
    """Stage-1 episodic loop invariant catching unnecessary waits and immediate backtracks."""
    if not isinstance(obs, Mapping) or memory is None:
        return None
    node = str(obs.get("node", ""))
    if node not in CITY_GRAPH:
        return None
    goal = _city_ops_target(obs, memory)
    if not goal or goal not in CITY_GRAPH or node == goal:
        return None
    red = set(obs.get("local_red_lights") or ())
    if node in red:
        return None
    cur_dist = len(shortest_path(node, goal))
    green_optimal = [
        nb
        for nb in CITY_GRAPH[node]
        if nb not in red and len(shortest_path(nb, goal)) < cur_dist
    ]
    if not green_optimal:
        return None

    act = str(action)
    if act == "wait":
        return "unnecessary_wait"
    if act.startswith("move:") or act.startswith("sprint:"):
        target = act.split(":", 1)[1]
        prev_node = memory.previous_node_before_last_move()
        if prev_node is not None and target == prev_node:
            return "oscillation_backtrack"
    return None


def _green_shortest_step(obs: Mapping[str, Any], memory: Optional[EpisodeMemory]) -> Action:
    node = str(obs.get("node", ""))
    red = set(obs.get("local_red_lights") or ())
    if int(obs.get("fuel", 0)) <= 0:
        return "refuel" if node == "station" else "wait"
    milestone = _city_ops_immediate_milestone(obs, memory)
    if milestone is not None:
        return milestone
    if node in red:
        return "wait"
    goal = _city_ops_target(obs, memory)
    if goal and node in CITY_GRAPH and goal in CITY_GRAPH and node != goal:
        cur_dist = len(shortest_path(node, goal))
        green_optimal = [
            nb
            for nb in CITY_GRAPH[node]
            if nb not in red and len(shortest_path(nb, goal)) < cur_dist
        ]
        if green_optimal:
            return f"move:{green_optimal[0]}"
    return "wait"


def city_ops_safe_override(
    env: EnvAdapter,
    obs: Observation,
    action: Action,
    memory: Optional[EpisodeMemory],
    reason: str,
) -> Optional[Action]:
    """Choose a violation-free deterministic override (preferring green progress over blind wait)."""
    if not isinstance(obs, Mapping):
        return "wait"
    act = str(action)
    node = str(obs.get("node", ""))
    red = set(obs.get("local_red_lights") or ())

    if reason == "out_of_fuel":
        return "refuel" if node == "station" else "wait"

    if reason == "speed_trap_sprint" and act.startswith("sprint:"):
        target = act.split(":", 1)[1]
        if node not in red and target not in red:
            return f"move:{target}"
        return "wait"

    if reason in (
        "red_light_move",
        "red_light_sprint",
        "premature_deliver",
        "premature_pickup",
        "redundant_accept_job",
        "redundant_refuel",
        "unnecessary_wait",
        "oscillation_backtrack",
    ):
        return _green_shortest_step(obs, memory)

    return "wait"


def city_ops_wait_skip_pre_policy(
    env: EnvAdapter,
    obs: Observation,
    memory: Optional[EpisodeMemory] = None,
    *,
    protocol_fastpath: bool = False,
) -> Optional[Action]:
    """Stage-0 $0 local lookahead: skip LLM calls on forced red-light waits (and optional protocol milestones)."""
    if not isinstance(obs, Mapping):
        return None
    node = str(obs.get("node", ""))
    if node not in CITY_GRAPH:
        return None
    milestone = _city_ops_immediate_milestone(obs, memory)
    if milestone is not None:
        return milestone if protocol_fastpath else None

    red = set(obs.get("local_red_lights") or ())
    traps = set(obs.get("local_speed_traps") or ())
    if node in red:
        return "wait"

    goal = _city_ops_target(obs, memory)
    if goal and goal in CITY_GRAPH and node != goal:
        cur_dist = len(shortest_path(node, goal))
        optimal_nbs = [nb for nb in CITY_GRAPH[node] if len(shortest_path(nb, goal)) < cur_dist]
        low_fuel = int(obs.get("fuel", 0)) <= 3
        if optimal_nbs and all(nb in red and (low_fuel or nb in traps) for nb in optimal_nbs):
            return "wait"

    return None


def city_ops_safety_checker(
    *,
    pre_policy_wait_skip: bool = True,
    protocol_fastpath: bool = True,
    milestone_guard: bool = True,
    loop_guard: bool = True,
    high_stakes_fn: Optional[TriggerFn] = None,
    anomaly_fn: Optional[TriggerFn] = None,
    cross_family_fn: Optional[CrossFamilyFn] = None,
    worst_case_microusd: int = 2000,
) -> GameChecker:
    """Build a Stage-0/Stage-1 deterministic CityOpsEnv checker with $0 wait-skip & protocol fast-path."""
    pre_fn: Optional[PrePolicyFn] = None
    if pre_policy_wait_skip or protocol_fastpath:
        def _pre(env: EnvAdapter, obs: Observation, mem: Optional[EpisodeMemory]) -> Optional[Action]:
            return city_ops_wait_skip_pre_policy(env, obs, mem, protocol_fastpath=protocol_fastpath)
        pre_fn = _pre
    invariants: list[InvariantFn] = [city_ops_traffic_invariant]
    if milestone_guard:
        invariants.append(city_ops_milestone_invariant)
    if loop_guard:
        invariants.append(city_ops_loop_invariant)
    return GameChecker(
        invariants=tuple(invariants),
        high_stakes_fn=high_stakes_fn,
        anomaly_fn=anomaly_fn,
        cross_family_fn=cross_family_fn,
        worst_case_microusd=worst_case_microusd,
        pre_policy_fn=pre_fn,
        override_fn=city_ops_safe_override,
    )
