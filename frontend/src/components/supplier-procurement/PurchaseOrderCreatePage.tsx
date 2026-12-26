"use client";

import { useRouter } from "next/navigation";
import { CreatePurchaseOrderModal } from "./CreatePurchaseOrderModal";
import {
  BoardActionBar,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "./BoardKit";

/**
 * PR-07 Create or edit purchase order — the approved board page.
 *
 * The body is the modal's own state and submission path (one immutable attempt,
 * durable attempt store, read-only register recovery), rendered in the board's
 * two-column layout. The action bar carries the board's three actions.
 */
export function PurchaseOrderCreatePage() {
  const router = useRouter();
  return (
    <BoardPage
      title="Create or edit purchase order"
      subtitle="Complete the details, then review your changes."
      mobileAction={{
        label: "Save purchase order",
        onClick: () => (document.getElementById("po-create-form") as HTMLFormElement | null)?.requestSubmit(),
      }}
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push("/dashboard/purchase-orders")}>Cancel</BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Line items are not part of the purchase-order create contract">Add line</BoardSecondaryAction>
          <BoardPrimaryAction>
            <button type="submit" form="po-create-form" className="disabled:cursor-not-allowed">Save purchase order</button>
          </BoardPrimaryAction>
        </BoardActionBar>
      }
    >
      <CreatePurchaseOrderModal
        variant="board"
        onClose={() => router.push("/dashboard/purchase-orders")}
        onCreated={(message) => { router.push(`/dashboard/purchase-orders?state=created&notice=${encodeURIComponent(message)}`); }}
      />
    </BoardPage>
  );
}
