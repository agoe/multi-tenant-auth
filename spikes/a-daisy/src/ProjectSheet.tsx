import { useState } from "react";
import { managers } from "@spike/shared";
import { Combobox } from "./ui/Combobox.tsx";
import { ConfirmDiscard, Dialog } from "./ui/Dialog.tsx";
import { useToast } from "./ui/Toast.tsx";

/** The second, stacked sheet: a small form with its own dirty-guard. */
export function ProjectSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [lead, setLead] = useState("");
  const [confirm, setConfirm] = useState(false);
  const dirty = name !== "" || lead !== "";
  const requestClose = () => (dirty ? setConfirm(true) : onClose());
  return (
    <>
      <Dialog
        variant="sheet"
        title="New project"
        onRequestClose={requestClose}
        footer={
          <>
            <button type="button" className="btn" onClick={requestClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                toast("success", `Created project ${name || "(unnamed)"}`);
                onClose();
              }}
            >
              Create
            </button>
          </>
        }
      >
        <div className="fieldset">
          <label className="fieldset-legend" htmlFor="p-name">
            Project name
          </label>
          <input id="p-name" className="input w-full" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Combobox label="Project lead" options={managers} value={lead} onChange={setLead} placeholder="Search by name or team" />
      </Dialog>
      {confirm && (
        <ConfirmDiscard
          onKeep={() => setConfirm(false)}
          onDiscard={() => {
            setConfirm(false);
            onClose();
          }}
        />
      )}
    </>
  );
}
