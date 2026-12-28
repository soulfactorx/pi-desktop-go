import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { HostEntry } from "./bridge";

/** Where something was copied from, and whether it or its original changed since. */
export function CopiedFrom({ copy, hosts }: { copy: bridge.Copy; hosts: HostEntry[] }) {
  const [now, setNow] = useState<string[]>([]);
  useEffect(() => {
    let gone = false;
    const look = async (host: string, root: string, changed: string, missing: string) => {
      // A machine that can't be reached now tells nothing.
      const b = await bridge.readBundle(host, root, true).catch(() => undefined);
      return !b ? "" : !b.exists ? missing : b.mark === copy.mark ? "" : changed;
    };
    void Promise.all([look(copy.host, copy.root, "여기서 고침", ""), look(copy.from, copy.fromRoot, "원본이 바뀜", "원본이 없어짐")]).then(
      (all) => gone || setNow(all.filter(Boolean)),
    );
    return () => void (gone = true);
  }, [copy]);
  return <small>{[`${hosts.find((h) => h.id === copy.from)?.name ?? copy.from}에서 복사함`, ...now].join(" · ")}</small>;
}
