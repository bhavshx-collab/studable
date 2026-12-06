"""
Studable API — Connection & Direct Conversation REST endpoints.

Endpoints:
  GET    /api/v1/connections                    – list accepted & pending connections
  POST   /api/v1/connections/request            – send a connection request
  POST   /api/v1/connections/{id}/accept        – accept an incoming connection request
  POST   /api/v1/connections/{id}/reject        – decline an incoming connection request
  DELETE /api/v1/connections/{id}               – cancel outgoing request or remove connection
  POST   /api/v1/connections/with/{peer_id}/conversation – open/resume active chat with accepted connection
"""

import uuid
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from redis.asyncio import Redis
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.dependencies import get_current_user, get_db
from app.core.limiter import limiter
from app.core.pubsub import publish_to_user
from app.core.redis import get_redis
from app.models.block import Block
from app.models.connection import Connection
from app.models.conversation import Conversation
from app.models.notification import Notification
from app.models.user import User
from app.services.matching_service import format_peer_summary
from app.services.messaging_service import is_blocked

router = APIRouter(prefix="/connections", tags=["Connections"])


# ── Schemas ──────────────────────────────────────────────────────────────────


class ConnectionRequestCreate(BaseModel):
    target_user_id: str
    shared_topic: Optional[str] = Field(None, max_length=255)


class ConnectionOut(BaseModel):
    id: str
    status: str  # accepted | pending_incoming | pending_outgoing
    shared_topic: Optional[str] = None
    connected_at: Optional[str] = None
    user: dict[str, Any]


# ── Helpers ──────────────────────────────────────────────────────────────────


def _load_user_full(db: Session, user_id: str) -> Optional[User]:
    return (
        db.execute(
            select(User)
            .options(
                joinedload(User.interests),
                joinedload(User.skills),
                joinedload(User.languages),
                joinedload(User.sent_connections),
                joinedload(User.received_connections),
            )
            .where(User.id == user_id)
        )
        .unique()
        .scalar_one_or_none()
    )


def _serialize_connection(conn: Connection, viewer_id: str, peer: User) -> dict[str, Any]:
    if conn.status == "accepted":
        rel_status = "accepted"
    elif conn.requester_id == viewer_id:
        rel_status = "pending_outgoing"
    else:
        rel_status = "pending_incoming"

    ts = conn.updated_at if conn.status == "accepted" else conn.created_at
    return {
        "id": conn.id,
        "status": rel_status,
        "shared_topic": conn.shared_topic,
        "connected_at": ts.isoformat() if ts else None,
        "user": format_peer_summary(peer),
    }


def _serialize_notification(n: Notification) -> dict[str, Any]:
    return {
        "id": n.id,
        "type": n.type,
        "title": n.title,
        "description": n.description or "",
        "timestamp": n.created_at.isoformat() if n.created_at else "",
        "read": bool(n.is_read),
        "relatedUserId": n.related_user_id,
        "relatedEntityId": n.related_entity_id,
    }


# ── Endpoints ────────────────────────────────────────────────────────────────


@router.get("", summary="List connections and pending requests")
def list_connections(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> List[ConnectionOut]:
    rows = (
        db.execute(
            select(Connection)
            .where(
                Connection.status.in_(["pending", "accepted"]),
                or_(
                    Connection.requester_id == current_user.id,
                    Connection.recipient_id == current_user.id,
                ),
            )
            .order_by(Connection.updated_at.desc())
        )
        .scalars()
        .all()
    )

    if not rows:
        return []

    # Exclude any blocked pairs
    block_rows = (
        db.execute(
            select(Block).where(
                or_(
                    Block.blocker_id == current_user.id,
                    Block.blocked_id == current_user.id,
                )
            )
        )
        .scalars()
        .all()
    )
    blocked_ids = {
        b.blocked_id if b.blocker_id == current_user.id else b.blocker_id
        for b in block_rows
    }

    peer_ids = [
        (c.recipient_id if c.requester_id == current_user.id else c.requester_id)
        for c in rows
    ]
    peer_ids = [pid for pid in set(peer_ids) if pid not in blocked_ids]
    if not peer_ids:
        return []

    peers = (
        db.execute(
            select(User)
            .options(
                joinedload(User.interests),
                joinedload(User.skills),
                joinedload(User.languages),
                joinedload(User.sent_connections),
                joinedload(User.received_connections),
            )
            .where(User.id.in_(peer_ids), User.deleted_at.is_(None), User.is_suspended.is_(False))
        )
        .unique()
        .scalars()
        .all()
    )
    peer_map = {u.id: u for u in peers}

    results: List[ConnectionOut] = []
    for conn in rows:
        pid = conn.recipient_id if conn.requester_id == current_user.id else conn.requester_id
        peer = peer_map.get(pid)
        if peer is None:
            continue
        results.append(ConnectionOut(**_serialize_connection(conn, current_user.id, peer)))
    return results


@router.post("/request", status_code=status.HTTP_201_CREATED, summary="Send connection request")
@limiter.limit("30/minute")
async def request_connection(
    request: Request,
    body: ConnectionRequestCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> ConnectionOut:
    target_id = body.target_user_id.strip()
    if target_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot send a connection request to yourself.",
        )

    target = _load_user_full(db, target_id)
    if target is None or target.deleted_at is not None or target.is_suspended:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if is_blocked(db, current_user.id, target_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot connect with a blocked user.",
        )

    existing = (
        db.execute(
            select(Connection).where(
                or_(
                    and_(
                        Connection.requester_id == current_user.id,
                        Connection.recipient_id == target_id,
                    ),
                    and_(
                        Connection.requester_id == target_id,
                        Connection.recipient_id == current_user.id,
                    ),
                )
            )
        )
        .scalars()
        .first()
    )

    me_full = _load_user_full(db, current_user.id) or current_user

    if existing:
        if existing.status == "accepted":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You are already connected with this user.",
            )
        if existing.status == "pending":
            if existing.requester_id == current_user.id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Connection request already pending.",
                )
            # Mutual interest: recipient already requested us — accept immediately
            existing.status = "accepted"
            if body.shared_topic and not existing.shared_topic:
                existing.shared_topic = body.shared_topic.strip()
            notif = Notification(
                id=str(uuid.uuid4()),
                user_id=target_id,
                type="connection_accepted",
                title="Connection accepted",
                description=f"{current_user.display_name} accepted your connection request.",
                related_user_id=current_user.id,
                related_entity_id=existing.id,
            )
            db.add(notif)
            db.commit()
            db.refresh(existing)
            db.refresh(notif)

            await publish_to_user(redis, target_id, {
                "type": "connection.accepted",
                "connection": _serialize_connection(existing, target_id, me_full),
            })
            await publish_to_user(redis, target_id, {
                "type": "notification.new",
                "notification": _serialize_notification(notif),
            })
            return ConnectionOut(**_serialize_connection(existing, current_user.id, target))

        # Previously rejected -> re-open as new pending request from current_user
        existing.requester_id = current_user.id
        existing.recipient_id = target_id
        existing.status = "pending"
        existing.shared_topic = body.shared_topic.strip() if body.shared_topic else existing.shared_topic
        conn = existing
    else:
        conn = Connection(
            id=str(uuid.uuid4()),
            requester_id=current_user.id,
            recipient_id=target_id,
            status="pending",
            shared_topic=body.shared_topic.strip() if body.shared_topic else None,
        )
        db.add(conn)

    db.flush()

    notif = Notification(
        id=str(uuid.uuid4()),
        user_id=target_id,
        type="connection_request",
        title="New connection request",
        description=(
            f"{current_user.display_name} sent you a connection request"
            + (f" after discussing {conn.shared_topic}." if conn.shared_topic else ".")
        ),
        related_user_id=current_user.id,
        related_entity_id=conn.id,
    )
    db.add(notif)
    db.commit()
    db.refresh(conn)
    db.refresh(notif)

    # Real-time updates to recipient
    await publish_to_user(redis, target_id, {
        "type": "connection.requested",
        "connection": _serialize_connection(conn, target_id, me_full),
    })
    await publish_to_user(redis, target_id, {
        "type": "notification.new",
        "notification": _serialize_notification(notif),
    })

    return ConnectionOut(**_serialize_connection(conn, current_user.id, target))


@router.post("/{connection_id}/accept", summary="Accept incoming connection request")
async def accept_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> ConnectionOut:
    conn = db.get(Connection, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connection request not found.")
    if conn.recipient_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to accept this request.")
    if conn.status != "pending":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Request is already {conn.status}.")
    if is_blocked(db, current_user.id, conn.requester_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Blocked relationship.")

    conn.status = "accepted"
    notif = Notification(
        id=str(uuid.uuid4()),
        user_id=conn.requester_id,
        type="connection_accepted",
        title="Connection accepted",
        description=f"{current_user.display_name} accepted your connection request.",
        related_user_id=current_user.id,
        related_entity_id=conn.id,
    )
    db.add(notif)
    db.commit()
    db.refresh(conn)
    db.refresh(notif)

    requester = _load_user_full(db, conn.requester_id)
    me_full = _load_user_full(db, current_user.id) or current_user

    if requester:
        await publish_to_user(redis, conn.requester_id, {
            "type": "connection.accepted",
            "connection": _serialize_connection(conn, conn.requester_id, me_full),
        })
        await publish_to_user(redis, conn.requester_id, {
            "type": "notification.new",
            "notification": _serialize_notification(notif),
        })

    if requester is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Requester no longer exists.")

    return ConnectionOut(**_serialize_connection(conn, current_user.id, requester))


@router.post("/{connection_id}/reject", summary="Reject incoming connection request")
async def reject_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    conn = db.get(Connection, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connection request not found.")
    if conn.recipient_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to reject this request.")
    if conn.status != "pending":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Request is already {conn.status}.")

    conn.status = "rejected"
    db.commit()

    await publish_to_user(redis, conn.requester_id, {
        "type": "connection.removed",
        "connection_id": conn.id,
    })
    return {"rejected": True, "connection_id": conn.id}


@router.delete("/{connection_id}", summary="Cancel outgoing request or remove connection")
async def delete_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    conn = db.get(Connection, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connection not found.")
    if current_user.id not in (conn.requester_id, conn.recipient_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    peer_id = conn.recipient_id if conn.requester_id == current_user.id else conn.requester_id
    db.delete(conn)
    db.commit()

    await publish_to_user(redis, peer_id, {
        "type": "connection.removed",
        "connection_id": connection_id,
    })
    return {"removed": True, "connection_id": connection_id}


@router.post("/with/{peer_id}/conversation", summary="Open or resume active chat with an accepted connection")
def open_connection_conversation(
    peer_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if peer_id == current_user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot chat with yourself.")

    peer = _load_user_full(db, peer_id)
    if peer is None or peer.deleted_at is not None or peer.is_suspended:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if is_blocked(db, current_user.id, peer_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot chat with blocked user.")

    conn = (
        db.execute(
            select(Connection).where(
                Connection.status == "accepted",
                or_(
                    and_(
                        Connection.requester_id == current_user.id,
                        Connection.recipient_id == peer_id,
                    ),
                    and_(
                        Connection.requester_id == peer_id,
                        Connection.recipient_id == current_user.id,
                    ),
                ),
            )
        )
        .scalars()
        .first()
    )
    if conn is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You must be connected with this user to start a direct conversation.",
        )

    conv = (
        db.execute(
            select(Conversation).where(
                Conversation.status == "active",
                or_(
                    and_(
                        Conversation.participant_a == current_user.id,
                        Conversation.participant_b == peer_id,
                    ),
                    and_(
                        Conversation.participant_a == peer_id,
                        Conversation.participant_b == current_user.id,
                    ),
                ),
            )
        )
        .scalars()
        .first()
    )

    if conv is None:
        conv = Conversation(
            id=str(uuid.uuid4()),
            participant_a=current_user.id,
            participant_b=peer_id,
            topic=conn.shared_topic or "Direct Connection",
            matching_mode="interest",
            status="active",
        )
        db.add(conv)
        db.commit()
        db.refresh(conv)

    return {
        "id": conv.id,
        "participant_a": conv.participant_a,
        "participant_b": conv.participant_b,
        "topic": conv.topic,
        "matching_mode": conv.matching_mode,
        "status": conv.status,
        "created_at": conv.created_at.isoformat(),
        "ended_at": conv.ended_at.isoformat() if conv.ended_at else None,
        "peer": format_peer_summary(peer),
    }
