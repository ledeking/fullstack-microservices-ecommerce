import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { NotificationItem } from "../types";

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);

  async function load() {
    const res = await api<{ data: NotificationItem[] }>("/notifications");
    setItems(res.data);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  return (
    <div className="page narrow">
      <h1>Inbox</h1>
      <div className="stack">
        {items.map((item) => (
          <button
            key={item.id}
            className={`row-card notice ${item.read ? "read" : ""}`}
            onClick={async () => {
              await api(`/notifications/${item.id}/read`, { method: "PATCH" });
              await load();
            }}
          >
            <strong>{item.title}</strong>
            <p>{item.body}</p>
            <span className="muted">{new Date(item.createdAt).toLocaleString()}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
