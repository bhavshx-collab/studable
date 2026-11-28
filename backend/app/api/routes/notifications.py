"""
Studable API — Notification REST endpoints.

Endpoints:
  GET  /api/v1/notifications          – list current user's notifications
  POST /api/v1/notifications/read-all – mark all unread notifications as read
  POST /api/v1/notifications/{id}/read – mark one notification as read
"""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import and_, select, update
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, get_db
from app.models.notification import Notification
from app.models.user import User

router = APIRouter(prefix="/notifications", tags=["Notifications"])


class NotificationOut(BaseModel):
    id: str
    type: str
    title: str
    description: str
    timestamp: str
    read: bool
    relatedUserId: Optional[str] = None
    relatedEntityId: Optional[str] = None


@router.get("", summary="List my notifications")
def list_notifications(
    limit: int = Query(50, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> List[NotificationOut]:
    rows = (
        db.execute(
            select(Notification)
            .where(Notification.user_id == current_user.id)
            .order_by(Notification.created_at.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )
    return [
        NotificationOut(
            id=n.id,
            type=n.type,
            title=n.title,
            description=n.description or "",
            timestamp=n.created_at.isoformat(),
            read=bool(n.is_read),
            relatedUserId=n.related_user_id,
            relatedEntityId=n.related_entity_id,
        )
        for n in rows
    ]


@router.post("/read-all", summary="Mark all notifications read")
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    res = db.execute(
        update(Notification)
        .where(
            and_(
                Notification.user_id == current_user.id,
                Notification.is_read.is_(False),
            )
        )
        .values(is_read=True)
    )
    db.commit()
    return {"marked_read": res.rowcount}


@router.post("/{notification_id}/read", summary="Mark a single notification read")
def mark_notification_read(
    notification_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    notif = db.get(Notification, notification_id)
    if notif is None or notif.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found.",
        )
    if not notif.is_read:
        notif.is_read = True
        db.commit()
    return {"id": notif.id, "read": True}
