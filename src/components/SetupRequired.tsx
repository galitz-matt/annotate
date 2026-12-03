import { Inline } from "./Inline";
import { ProviderStates, describeStatus, PROVIDER_INFO } from "../lib/providers";
import { Provider } from "../lib/types";

const ORDER: Provider[] = ["claude", "codex"];

/** Shown instead of the welcome screen until at least one AI CLI is installed and usable. */
export function SetupRequired({
    states,
    checking,
    onRecheck,
    onSettings,
}: {
    states: ProviderStates;
    checking: boolean;
    onRecheck: () => void;
    onSettings: () => void;
}) {
    return (
        <div className="welcome setup">
            <h1>One more step</h1>
            <p>
                Annotate uses <strong>Claude Code</strong> or <strong>Codex</strong> to talk to AI with the subscription you already have. Set up at
                least one of them to start opening documents.
            </p>
            <div className="setup-cards">
                {ORDER.map((p) => {
                    const d = describeStatus(p, states[p]);
                    return (
                        <div key={p} className={`setup-card ${d.state}`}>
                            <div className="setup-card-head">
                                <span className="setup-name">{PROVIDER_INFO[p].name}</span>
                                <span className={`chip ${d.state}`}>{d.state === "ready" ? "Ready" : d.state === "warn" ? "Needs attention" : "Not installed"}</span>
                            </div>
                            <p>
                                <Inline text={d.text} />
                            </p>
                        </div>
                    );
                })}
            </div>
            <div className="setup-actions">
                <button className="primary" onClick={onRecheck} disabled={checking}>
                    {checking ? "Checking…" : "Check again"}
                </button>
                <button onClick={onSettings}>Settings</button>
            </div>
            <p className="hint">Installed it somewhere unusual? Set its path in Settings. Annotate also re-checks whenever you come back to this window.</p>
        </div>
    );
}
