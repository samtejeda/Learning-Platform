"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * Shown IN PLACE of the player when the server answers 403 "locked" while the
 * student is watching (a professor un-published the earlier lecture, or turned
 * its quick check question on). Not an error: the lecture page is asked once to
 * re-render, and the server then returns the designed locked screen. If the
 * page doesn't change, "Reload" is the fallback.
 */
export function LockedNotice() {
  const router = useRouter();
  useEffect(() => {
    router.refresh();
  }, [router]);
  return (
    <div className="space-y-3">
      <Alert tone="warning">
        This lecture has just been locked, so it can&apos;t keep playing. Reloading the page to show why…
      </Alert>
      <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}
