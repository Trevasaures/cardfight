"""
Card catalog services.

These helpers handle card/card-printing creation, search, updates, and duplicate
protection. Routes should stay thin and call into this service layer.
"""

from itertools import combinations
import re

from flask import current_app
from sqlalchemy import or_

from backend.database import db
from backend.errors import ConflictError, NotFoundError, ValidationError
from backend.models import Card, CardPrinting, DeckCard
from backend.services.card_images import (
    checked_image_id,
    normalize_image_id,
    touch_images,
)
from backend.services.card_types import CREST_CARD_TYPES, crest_card_type
from backend.services.card_set_names import (
    list_set_options,
    lookup_set_name,
    remember_custom_set,
)
from backend.services.nations import NATION_ICONS


CARD_NATION_OPTIONS = list(NATION_ICONS)

NATIONLESS_CARD_OPTION = "Nationless"

CARD_TYPE_OPTIONS = [
    "Normal Unit",
    "Trigger Unit",
    "G Unit",
    "Normal Order",
    "Blitz Order",
    "Set Order",
    "Crest",
    "Ride Deck Crest",
]

CARD_GRADE_OPTIONS = [0, 1, 2, 3, 4]
TRIGGER_TYPE_OPTIONS = ["Critical", "Draw", "Front", "Heal", "Over", "Stand"]
_TRIGGER_LABELS = {
    (subtype + suffix).lower(): subtype
    for subtype in TRIGGER_TYPE_OPTIONS
    for suffix in ("", " Trigger", "Trigger")
}


CARD_FIELDS = {
    "name",
    "grade",
    "nation",
    "card_type",
    "clan",
    "race",
    "power",
    "shield",
    "critical",
    "trigger_type",
    "skill_text",
    "flavor_text",
    "source",
    "external_id",
}

PRINTING_FIELDS = {
    "set_code",
    "set_name",
    "card_number",
    "rarity",
    "image_url",
    "image_id",
    "product_url",
    "source",
    "external_id",
}


class DuplicateCardPrintingError(ConflictError):
    def __init__(self, card):
        super().__init__(
            f"Card printing already exists for '{card.name}'. Use the existing card instead."
        )
        self.card = card


class DuplicateCardNameError(ConflictError):
    def __init__(self, card):
        super().__init__(
            f"Card '{card.name}' already exists. Add another printing to the existing card instead."
        )
        self.card = card


def _clean_string(value):
    if value is None:
        return None

    cleaned = str(value).strip()
    return cleaned or None


def _normalize_printing_value(value):
    return (_clean_string(value) or "").upper()


def _int_or_none(value, field_name):
    if value in (None, ""):
        return None

    # Form selects send decimal strings. Never truncate fractions or turn
    # JSON booleans into grade/critical values. Match PostgreSQL INTEGER.
    if isinstance(value, str) and re.fullmatch(r"[+-]?[0-9]{1,10}", value.strip()):
        value = int(value)
    if type(value) is not int or not -(2**31) <= value < 2**31:
        raise ValidationError(f"{field_name} must be a 32-bit integer")
    return value


def _grade_or_none(value):
    grade = _int_or_none(value, "grade")

    if grade is not None and grade not in CARD_GRADE_OPTIONS:
        raise ValidationError("grade must be between 0 and 4")

    return grade


def _grade_for_card_type(value, card_type):
    # Crests are markers with no printed grade; old form values must not turn
    # them into units when the user changes the type.
    if card_type in CREST_CARD_TYPES:
        return None
    grade = _grade_or_none(value)
    if grade is None:
        raise ValidationError("grade is required for cards other than crests")
    return grade


def _validate_grade_change_for_ride_decks(card, next_grade):
    ride_entries = card.deck_entries.filter(DeckCard.zone == "ride").all()
    if not ride_entries:
        return

    if next_grade not in {0, 1, 2, 3}:
        raise ValidationError(
            "A card used in a ride deck must remain grade 0, 1, 2, or 3"
        )

    for ride_entry in ride_entries:
        duplicate_grade = (
            DeckCard.query.join(Card)
            .filter(
                DeckCard.deck_version_id == ride_entry.deck_version_id,
                DeckCard.zone == "ride",
                DeckCard.card_id != card.id,
                Card.grade == next_grade,
            )
            .first()
        )

        if duplicate_grade:
            raise ValidationError(
                f"This change would duplicate grade {next_grade} in a ride deck"
            )


def _required_card_text(value, field_name):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ValidationError(f"{field_name} is required")
    if not isinstance(value, str) or "\x00" in value:
        raise ValidationError(f"{field_name} must be text without null characters")
    value = value.strip()
    limit = Card.__table__.c[field_name].type.length
    if len(value) > limit:
        raise ValidationError(f"{field_name} must be at most {limit} characters")
    return value


def _card_type_value(value):
    cleaned = _required_card_text(value, "card_type")
    return crest_card_type(cleaned) or cleaned


def _is_trigger_card_type(card_type):
    label = " ".join(card_type.lower().split())
    return label in {"trigger", "trigger unit"} or (
        label.endswith("trigger") and label in _TRIGGER_LABELS
    )


def _trigger_type_for_card(value, card_type):
    if value is None or card_type in CREST_CARD_TYPES:
        return None
    if not isinstance(value, str):
        raise ValidationError("trigger_type must be a string or null")

    label = " ".join(value.lower().split())
    if not label:
        return None
    if not _is_trigger_card_type(card_type):
        raise ValidationError("trigger_type is only valid for trigger units")
    if label not in _TRIGGER_LABELS:
        raise ValidationError(
            "trigger_type must be one of " + ", ".join(TRIGGER_TYPE_OPTIONS)
        )
    return _TRIGGER_LABELS[label]


def _card_nation_or_none(value):
    nation = _clean_string(value)

    if nation and nation.lower() in {"nationless", "none"}:
        return None

    return nation


def _filter_card_nation(query, value):
    nation = _clean_string(value)

    if not nation:
        return query

    if nation.lower() in {"nationless", "none"}:
        return query.filter(
            or_(
                Card.nation.is_(None),
                Card.nation == "",
                Card.nation.ilike("none"),
            )
        )

    return query.filter(Card.nation == nation)


def _card_payload(payload):
    card_type = _card_type_value(payload.get("card_type"))
    crest = card_type in CREST_CARD_TYPES
    return {
        "name": _required_card_text(payload.get("name"), "name"),
        "grade": _grade_for_card_type(payload.get("grade"), card_type),
        "nation": _card_nation_or_none(payload.get("nation")),
        "card_type": card_type,
        "clan": _clean_string(payload.get("clan")),
        "race": _clean_string(payload.get("race")),
        "power": None if crest else _int_or_none(payload.get("power"), "power"),
        "shield": None if crest else _int_or_none(payload.get("shield"), "shield"),
        "critical": (
            None if crest else _int_or_none(payload.get("critical"), "critical")
        ),
        "trigger_type": _trigger_type_for_card(payload.get("trigger_type"), card_type),
        "skill_text": _clean_string(payload.get("skill_text")) or "",
        "flavor_text": _clean_string(payload.get("flavor_text")) or "",
        "source": _clean_string(payload.get("source")) or "manual",
        "external_id": _clean_string(payload.get("external_id")),
    }


def _printing_payload(payload):
    set_code = _normalize_printing_value(payload.get("set_code")) or None

    return {
        "set_code": set_code,
        "set_name": lookup_set_name(set_code) or _clean_string(payload.get("set_name")),
        "card_number": _normalize_printing_value(payload.get("card_number")) or None,
        "rarity": _normalize_printing_value(payload.get("rarity")) or None,
        "image_url": _clean_string(payload.get("image_url")),
        "image_id": checked_image_id(payload.get("image_id")),
        "product_url": _clean_string(payload.get("product_url")),
        "source": _clean_string(payload.get("source")) or "manual",
        "external_id": _clean_string(payload.get("external_id")),
    }


def get_card_form_options():
    """Return shared choices for manual card creation and editing."""
    dual_nations = [
        f"{primary} / {secondary}"
        for primary, secondary in combinations(CARD_NATION_OPTIONS, 2)
    ]

    stored_nations = {
        cleaned
        for (value,) in db.session.query(Card.nation).distinct().all()
        if (cleaned := _clean_string(value)) and cleaned.lower() != "none"
    }
    stored_card_types = {
        _card_type_value(cleaned)
        for (value,) in db.session.query(Card.card_type).distinct().all()
        if (cleaned := _clean_string(value))
    }
    stored_grades = {
        value
        for (value,) in db.session.query(Card.grade).distinct().all()
        if value is not None
    }

    standard_nations = CARD_NATION_OPTIONS + dual_nations + [NATIONLESS_CARD_OPTION]
    extra_nations = sorted(stored_nations.difference(standard_nations))
    extra_card_types = sorted(stored_card_types.difference(CARD_TYPE_OPTIONS))

    return {
        "grades": sorted(set(CARD_GRADE_OPTIONS).union(stored_grades)),
        "nations": standard_nations + extra_nations,
        "card_types": CARD_TYPE_OPTIONS + extra_card_types,
        "trigger_types": TRIGGER_TYPE_OPTIONS,
        "sets": list_set_options(),
    }


def _has_printing_data(payload):
    return any(
        _clean_string(payload.get(field_name))
        for field_name in PRINTING_FIELDS
        if field_name != "source"
    )


def _find_printing_payload(payload):
    initial_printing = payload.get("printing")

    if isinstance(initial_printing, dict) and _has_printing_data(initial_printing):
        return _printing_payload(initial_printing)

    if _has_printing_data(payload):
        return _printing_payload(payload)

    return None


def find_duplicate_card_printing(
    name,
    set_code,
    card_number,
    rarity,
    exclude_printing_id=None,
):
    cleaned_name = _clean_string(name)
    cleaned_set_code = _normalize_printing_value(set_code)
    cleaned_card_number = _normalize_printing_value(card_number)
    cleaned_rarity = _normalize_printing_value(rarity)

    if not cleaned_name or not cleaned_set_code or not cleaned_card_number:
        return None

    query = (
        Card.query.join(CardPrinting)
        .filter(db.func.lower(Card.name) == cleaned_name.lower())
        .filter(
            db.func.coalesce(db.func.upper(CardPrinting.set_code), "")
            == cleaned_set_code
        )
        .filter(
            db.func.coalesce(db.func.upper(CardPrinting.card_number), "")
            == cleaned_card_number
        )
        .filter(
            db.func.coalesce(db.func.upper(CardPrinting.rarity), "") == cleaned_rarity
        )
    )

    if exclude_printing_id is not None:
        query = query.filter(CardPrinting.id != exclude_printing_id)

    return query.first()


def _raise_if_duplicate_printing(
    name,
    set_code,
    card_number,
    rarity,
    exclude_printing_id=None,
):
    duplicate = find_duplicate_card_printing(
        name=name,
        set_code=set_code,
        card_number=card_number,
        rarity=rarity,
        exclude_printing_id=exclude_printing_id,
    )

    if duplicate:
        raise DuplicateCardPrintingError(duplicate)


def get_card_or_raise(card_id):
    card = db.session.get(Card, card_id)

    if not card:
        raise NotFoundError("Card not found")

    return card


def get_card_printing_or_raise(printing_id):
    printing = db.session.get(CardPrinting, printing_id)

    if not printing:
        raise NotFoundError("Card printing not found")

    return printing


def list_cards_page(
    q=None,
    nation=None,
    grade=None,
    card_type=None,
    set_code=None,
    page=1,
    page_size=24,
    sort="name_asc",
):
    query = Card.query

    q = _clean_string(q)

    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(
                Card.name.ilike(like),
                Card.skill_text.ilike(like),
                Card.nation.ilike(like),
                Card.card_type.ilike(like),
                Card.printings.any(
                    or_(
                        CardPrinting.set_code.ilike(like),
                        CardPrinting.set_name.ilike(like),
                        CardPrinting.card_number.ilike(like),
                        CardPrinting.rarity.ilike(like),
                    )
                ),
            )
        )

    query = _filter_card_nation(query, nation)

    if grade not in (None, ""):
        query = query.filter(Card.grade == _int_or_none(grade, "grade"))

    card_type = _clean_string(card_type)
    if card_type:
        query = query.filter(Card.card_type == card_type)

    set_code = _normalize_printing_value(set_code)
    if set_code:
        query = query.filter(
            Card.printings.any(
                db.func.upper(CardPrinting.set_code) == set_code,
            )
        )

    try:
        safe_page = int(page)
    except (TypeError, ValueError):
        safe_page = 1

    try:
        safe_page_size = int(page_size)
    except (TypeError, ValueError):
        safe_page_size = 24

    safe_page = max(safe_page, 1)
    safe_page_size = min(max(safe_page_size, 1), 100)

    # Only known columns/directions are accepted, with a stable ID tie-breaker.
    sort_orders = {
        "name_asc": (Card.name.asc(),),
        "name_desc": (Card.name.desc(),),
        "grade_asc": (Card.grade.is_(None), Card.grade.asc(), Card.name.asc()),
        "grade_desc": (Card.grade.is_(None), Card.grade.desc(), Card.name.asc()),
        "newest": (Card.created_at.desc(),),
        "updated": (Card.updated_at.desc(),),
    }
    sort_order = sort_orders.get(sort)
    if sort_order is None:
        raise ValidationError("Invalid card library sort")

    total_items = query.count()
    total_pages = max((total_items + safe_page_size - 1) // safe_page_size, 1)
    safe_page = min(safe_page, total_pages)
    offset = (safe_page - 1) * safe_page_size

    cards = (
        query.order_by(*sort_order, Card.id.asc())
        .offset(offset)
        .limit(safe_page_size)
        .all()
    )

    return {
        "items": cards,
        "pagination": {
            "page": safe_page,
            "page_size": safe_page_size,
            "total_items": total_items,
            "total_pages": total_pages,
            "has_next": safe_page < total_pages,
            "has_prev": safe_page > 1,
        },
    }


def search_cards(
    q=None,
    nation=None,
    grade=None,
    card_type=None,
    set_code=None,
    limit=50,
):
    query = Card.query

    q = _clean_string(q)

    has_filters = any(
        [
            q and len(q) >= 2,
            _clean_string(nation),
            grade not in (None, ""),
            _clean_string(card_type),
            _clean_string(set_code),
        ]
    )

    if not has_filters:
        return []

    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(
                Card.name.ilike(like),
                Card.skill_text.ilike(like),
                Card.nation.ilike(like),
                Card.card_type.ilike(like),
                Card.printings.any(
                    or_(
                        CardPrinting.set_code.ilike(like),
                        CardPrinting.set_name.ilike(like),
                        CardPrinting.card_number.ilike(like),
                        CardPrinting.rarity.ilike(like),
                    )
                ),
            )
        )

    query = _filter_card_nation(query, nation)

    if grade not in (None, ""):
        query = query.filter(Card.grade == _int_or_none(grade, "grade"))

    card_type = _clean_string(card_type)
    if card_type:
        query = query.filter(Card.card_type == card_type)

    set_code = _normalize_printing_value(set_code)
    if set_code:
        query = query.filter(
            Card.printings.any(
                db.func.upper(CardPrinting.set_code) == set_code,
            )
        )

    try:
        safe_limit = int(limit)
    except (TypeError, ValueError):
        safe_limit = 50

    safe_limit = min(max(safe_limit, 1), 100)

    return query.order_by(Card.name.asc()).limit(safe_limit).all()


def create_card(payload):
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object")

    card_data = _card_payload(payload)
    printing_data = _find_printing_payload(payload)

    existing_query = Card.query.filter(
        db.func.lower(Card.name) == card_data["name"].lower()
    )
    # Markers can share the printed name of a unit. Keep printing identity
    # within the same marker type without weakening normal card deduplication.
    if card_data["card_type"] in CREST_CARD_TYPES:
        existing_query = existing_query.filter(Card.card_type == card_data["card_type"])
    else:
        existing_query = existing_query.filter(Card.card_type.notin_(CREST_CARD_TYPES))
    existing_card = existing_query.first()

    if existing_card:
        if printing_data:
            _raise_if_duplicate_printing(
                name=card_data["name"],
                set_code=printing_data.get("set_code"),
                card_number=printing_data.get("card_number"),
                rarity=printing_data.get("rarity"),
            )

        raise DuplicateCardNameError(existing_card)

    if printing_data:
        _raise_if_duplicate_printing(
            name=card_data["name"],
            set_code=printing_data.get("set_code"),
            card_number=printing_data.get("card_number"),
            rarity=printing_data.get("rarity"),
        )
        printing_data["image_id"] = normalize_image_id(
            printing_data["image_id"], card_data["card_type"]
        )

    card = Card(**card_data)

    db.session.add(card)
    db.session.flush()

    if printing_data:
        db.session.add(CardPrinting(card_id=card.id, **printing_data))
        touch_images(printing_data.get("image_id"))
        remember_custom_set(
            printing_data.get("set_code"),
            printing_data.get("set_name"),
        )

    db.session.commit()
    return card


def update_card(card_id, payload):
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object")

    card = get_card_or_raise(card_id)

    next_type = _card_type_value(payload.get("card_type", card.card_type))
    next_is_crest = next_type in CREST_CARD_TYPES

    next_values = {}

    for field_name in CARD_FIELDS:
        if field_name not in payload:
            continue

        if field_name == "grade":
            # Resolve the final card type below, independent of payload ordering.
            next_values[field_name] = payload.get(field_name)
        elif field_name in {"power", "shield", "critical"}:
            next_values[field_name] = (
                None
                if next_is_crest
                else _int_or_none(payload.get(field_name), field_name)
            )
        elif field_name in {"skill_text", "flavor_text"}:
            next_values[field_name] = _clean_string(payload.get(field_name)) or ""
        elif field_name == "card_type":
            next_values[field_name] = next_type
        elif field_name == "trigger_type":
            # An older editor may echo a legacy label during an unrelated edit.
            if next_type != card.card_type or payload[field_name] != card.trigger_type:
                next_values[field_name] = _trigger_type_for_card(
                    payload[field_name], next_type
                )
        elif field_name == "name":
            next_values[field_name] = _required_card_text(payload[field_name], field_name)
        elif field_name == "nation":
            next_values[field_name] = _card_nation_or_none(payload.get(field_name))
        else:
            next_values[field_name] = _clean_string(payload.get(field_name))

    next_name = next_values.get("name", card.name)

    if next_type != card.card_type:
        next_values["card_type"] = next_type
        if not _is_trigger_card_type(next_type):
            next_values["trigger_type"] = None
    if "grade" in next_values or "card_type" in next_values:
        next_values["grade"] = _grade_for_card_type(
            next_values.get("grade", card.grade), next_type
        )
    if next_is_crest:
        for field_name in ("grade", "power", "shield", "critical", "trigger_type"):
            next_values[field_name] = None
    local = current_app.config["AUTH_MODE"] == "local"
    if not local and (
        next_type != card.card_type or next_values.get("grade", card.grade) != card.grade
    ):
        # A hosted response must not reveal how a shared card is used in private
        # decks or invalidate those decks by changing its rules.
        raise ConflictError("A hosted catalog card keeps its original grade and card type.")
    if next_type != card.card_type:
        invalid_entries = card.deck_entries.filter(
            DeckCard.zone != "crest" if next_is_crest else DeckCard.zone == "crest"
        ).first()
        if invalid_entries:
            raise ValidationError(
                "Remove this card from incompatible deck zones before changing its type"
            )
        if next_type == "Ride Deck Crest":
            for entry in card.deck_entries.all():
                another_ride_crest = (
                    DeckCard.query.join(Card)
                    .filter(
                        DeckCard.deck_version_id == entry.deck_version_id,
                        DeckCard.zone == "crest",
                        DeckCard.card_id != card.id,
                        Card.card_type == "Ride Deck Crest",
                    )
                    .first()
                )
                if another_ride_crest:
                    raise ValidationError(
                        "A deck can include only one Ride Deck Crest; remove the other crest first"
                    )

    if local and "grade" in next_values:
        _validate_grade_change_for_ride_decks(card, next_values["grade"])

    printings = CardPrinting.query.filter_by(card_id=card.id).all()

    for printing in printings:
        _raise_if_duplicate_printing(
            name=next_name,
            set_code=printing.set_code,
            card_number=printing.card_number,
            rarity=printing.rarity,
            exclude_printing_id=printing.id,
        )

    # Card details and the primary printing (including artwork) save together.
    # Validate both before committing so a failed image/printing cannot partially save.
    if "printing" in payload:
        printing_payload = payload["printing"]
        if not isinstance(printing_payload, dict):
            raise ValidationError("Printing must be a JSON object")
        try:
            primary = (
                min(printings, key=lambda printing: printing.id) if printings else None
            )
            if primary:
                update_card_printing(
                    primary.id,
                    printing_payload,
                    commit=False,
                    card_name=next_name,
                    card_type=next_type,
                )
            else:
                add_card_printing(
                    card.id,
                    printing_payload,
                    commit=False,
                    card_name=next_name,
                    card_type=next_type,
                )
        except (ValueError, LookupError):
            db.session.rollback()
            raise

    if next_is_crest:
        try:
            # A text-only save also fixes old linked artwork, across this card's
            # printings. Other cards sharing the old bytes are never changed.
            for printing in printings:
                normalized_id = normalize_image_id(printing.image_id, next_type)
                touch_images(printing.image_id, normalized_id)
                printing.image_id = normalized_id
        except ValueError:
            db.session.rollback()
            raise

    for field_name, value in next_values.items():
        setattr(card, field_name, value)

    db.session.commit()
    return card


def add_card_printing(card_id, payload, *, commit=True, card_name=None, card_type=None):
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object")

    card = get_card_or_raise(card_id)
    printing_data = _printing_payload(payload)

    _raise_if_duplicate_printing(
        name=card_name or card.name,
        set_code=printing_data.get("set_code"),
        card_number=printing_data.get("card_number"),
        rarity=printing_data.get("rarity"),
    )
    printing_data["image_id"] = normalize_image_id(
        printing_data["image_id"], card_type or card.card_type
    )

    printing = CardPrinting(card_id=card.id, **printing_data)
    touch_images(printing_data.get("image_id"))

    db.session.add(printing)
    remember_custom_set(
        printing_data.get("set_code"),
        printing_data.get("set_name"),
    )
    if commit:
        db.session.commit()

    return printing


def update_card_printing(
    printing_id, payload, *, commit=True, card_name=None, card_type=None
):
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object")

    printing = get_card_printing_or_raise(printing_id)
    card = get_card_or_raise(printing.card_id)

    next_values = {
        "set_code": printing.set_code,
        "set_name": printing.set_name,
        "card_number": printing.card_number,
        "rarity": printing.rarity,
        "image_url": printing.image_url,
        "image_id": printing.image_id,
        "product_url": printing.product_url,
        "source": printing.source,
        "external_id": printing.external_id,
    }

    for field_name in PRINTING_FIELDS:
        if field_name not in payload:
            continue

        if field_name in {"set_code", "card_number", "rarity"}:
            next_values[field_name] = (
                _normalize_printing_value(payload.get(field_name)) or None
            )
        elif field_name == "image_id":
            next_values[field_name] = checked_image_id(payload.get(field_name))
        elif field_name == "source":
            next_values[field_name] = _clean_string(payload.get(field_name)) or "manual"
        else:
            next_values[field_name] = _clean_string(payload.get(field_name))

    mapped_set_name = lookup_set_name(next_values.get("set_code"))
    if mapped_set_name:
        next_values["set_name"] = mapped_set_name

    _raise_if_duplicate_printing(
        name=card_name or card.name,
        set_code=next_values.get("set_code"),
        card_number=next_values.get("card_number"),
        rarity=next_values.get("rarity"),
        exclude_printing_id=printing.id,
    )

    next_values["image_id"] = normalize_image_id(
        next_values["image_id"], card_type or card.card_type
    )

    touch_images(printing.image_id, next_values.get("image_id"))
    for field_name, value in next_values.items():
        setattr(printing, field_name, value)

    remember_custom_set(
        next_values.get("set_code"),
        next_values.get("set_name"),
    )

    if commit:
        db.session.commit()
    return printing
