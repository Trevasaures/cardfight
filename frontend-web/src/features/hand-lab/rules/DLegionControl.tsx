import { useState } from "react";
import type { TableCard, TableSession } from "../playtest";
import { toggleSelection } from "../selection";
import {
  D_LEGION_COST,
  D_LEGION_TRIGGER_LIMIT,
  dLegionStatus,
  resolveDLegion,
} from "./dLegion";
import type { RuleContext } from "./types";

type Props = {
  context: RuleContext;
  disabled: boolean;
  opponentGrade: number | null;
  onOpponentGradeChange: (grade: number | null) => void;
  onApply: (next: TableSession) => void;
};

const NO_MATE = "none";

type Draft = { session: TableSession; dropKeys: string[]; mate: string };

export function DLegionControl({ context, disabled, opponentGrade, onOpponentGradeChange, onApply }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  // A move or Undo can remove a cost card or the intended Mate while this
  // panel is open. Never convert a stale choice into a no-Mate activation.
  const { session } = context;
  const current = draft?.session === session ? draft : null;
  const dropKeys = current?.dropKeys ?? [];
  const mate = current?.mate ?? "";
  const status = dLegionStatus(context, opponentGrade, dropKeys);
  const { eligible, triggerKeys, selectedTriggers, mates, validCost } = status;
  const canConfirm = validCost && (
    mates.length === 0 || mate === NO_MATE || mates.some((card) => card.key === mate)
  );

  const labelFor = ({ entryId, key }: TableCard) =>
    `${context.entries.get(entryId)?.card?.name ?? "Card"} · copy ${Number(key.split(":")[1]) + 1}`;

  return (
    <details className="pt-d-legion">
      <summary>D-Legion</summary>
      <div className="pt-d-legion-controls">
        <label>
          Opponent’s Vanguard grade
          <select
            className="workspace-control"
            value={opponentGrade ?? ""}
            disabled={disabled}
            onChange={(event) => {
              const value = event.target.value;
              onOpponentGradeChange(value === "" ? null : Number(value));
            }}
          >
            <option value="">Choose grade…</option>
            <option value="0">Grade 0</option>
            <option value="1">Grade 1</option>
            <option value="2">Grade 2</option>
            <option value="3">Grade 3 or higher</option>
          </select>
        </label>
        {status.reason && <p className="pt-d-legion-hint">{status.reason}</p>}
        {status.hasUnclassifiedTrigger && (
          <p className="pt-d-legion-hint">Set the Trigger type in Card Library for unclassified triggers in Drop.</p>
        )}
        {status.ready && (
          <>
            <fieldset disabled={disabled}>
              <legend>Return four cards from Drop</legend>
              <p className="pt-d-legion-hint">
                {dropKeys.length}/{D_LEGION_COST} cards · {selectedTriggers}/{D_LEGION_TRIGGER_LIMIT} triggers selected ·{" "}
                {triggerKeys.size} eligible {triggerKeys.size === 1 ? "trigger" : "triggers"} in Drop
              </p>
              <p className="pt-d-legion-hint">Heal and Over Triggers are excluded.</p>
              <div className="pt-d-legion-cost">
                {eligible.map((card) => {
                  const checked = dropKeys.includes(card.key);
                  const trigger = triggerKeys.has(card.key);
                  return (
                    <label key={card.key}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && (dropKeys.length >= D_LEGION_COST ||
                          (trigger && selectedTriggers >= D_LEGION_TRIGGER_LIMIT))}
                        onChange={() => setDraft({
                          session, dropKeys: toggleSelection(dropKeys, card.key), mate: "",
                        })}
                      />
                      {labelFor(card)}{trigger ? " (Trigger)" : ""}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {validCost && (
              mates.length > 0 ? (
                <label>
                  Legion Mate
                  <select
                    className="workspace-control"
                    value={mate}
                    disabled={disabled}
                    onChange={(event) => setDraft({ session, dropKeys, mate: event.target.value })}
                  >
                    <option value="">Choose a mate…</option>
                    {mates.map((card) => (
                      <option key={card.key} value={card.key}>{labelFor(card)}</option>
                    ))}
                    <option value={NO_MATE}>Finish without a mate</option>
                  </select>
                </label>
              ) : (
                <p className="pt-d-legion-hint">No eligible mate in the deck after paying the cost. You can still finish the search and shuffle.</p>
              )
            )}
            <button
              type="button"
              className="cinema-button"
              disabled={disabled || !canConfirm}
              onClick={() => {
                const mateKey = !mate || mate === NO_MATE ? null : mate;
                const next = resolveDLegion(context, { opponentGrade, dropKeys, mateKey });
                if (next !== session) {
                  onApply(next);
                  setDraft(null);
                }
              }}
            >
              Confirm D-Legion
            </button>
          </>
        )}
      </div>
    </details>
  );
}
