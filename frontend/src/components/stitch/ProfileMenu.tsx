"use client";

import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";

/** Profile actions shared by the header avatar and the sidebar user card. */
export function ProfileMenu({
  userName,
  userRole,
  onClose,
}: {
  userName: string;
  userRole: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { logout } = useAuth();

  return (
    <div className="sk-menu" role="menu">
      <div className="sk-menu-head">
        <span className="sk-title-sm" style={{ textTransform: "capitalize" }}>{userName}</span>
        <span className="sk-body-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "capitalize" }}>{userRole}</span>
      </div>
      <button
        type="button"
        className="sk-menu-item sk-menu-row"
        role="menuitem"
        onClick={() => {
          onClose();
          router.push("/dashboard/settings");
        }}
      >
        <span aria-hidden="true" className="sk-i sk-i-16">settings</span>
        Account settings
      </button>
      <button
        type="button"
        className="sk-menu-item sk-menu-row"
        role="menuitem"
        onClick={() => {
          onClose();
          logout();
        }}
      >
        <span aria-hidden="true" className="sk-i sk-i-16">exit_to_app</span>
        Sign out
      </button>
    </div>
  );
}

export default ProfileMenu;
