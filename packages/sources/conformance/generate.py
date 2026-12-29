#!/usr/bin/env python3
"""Legge con Cobrix, dentro Spark vero, copybook e file inventati e ne salva i risultati.

Uso: python generate.py spark-cobol.jar,cobol-parser.jar
Serve un ambiente con pyspark (Scala 2.13) e i jar di Cobrix 2.11.3.
Scrive expected.json, letto dai test, e src/cobol/code-pages.json con le tabelle delle code page.
"""
import json
import random
import struct
import sys
import tempfile
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).parent
CODE_PAGES = (
    "common common_extended cp037 cp037_extended cp273 cp274 cp275 cp277 cp278 cp280 cp284 cp285 cp297 cp500 cp838 cp870 cp875 "
    "cp1025 cp1047 cp1140 cp1141 cp1142 cp1143 cp1144 cp1145 cp1146 cp1147 cp1148 cp1160"
).split()


def t(text, size=None):
    """Testo EBCDIC, riempito di spazi."""
    return text.ljust(size or len(text)).encode("cp037")


def p(value, size, sign=None):
    """COMP-3."""
    digits = str(abs(value)) + (sign or ("d" if value < 0 else "c"))
    return bytes.fromhex(digits.zfill(size * 2))


def b(value, size, order="big"):
    return value.to_bytes(size, order, signed=value < 0)


def rdw(data, order="big", extra=0):
    return (len(data) + extra).to_bytes(2, order) + b"\0\0" + data


def bdw(data, order="big", extra=0):
    raw = (len(data) + extra).to_bytes(2, "big") + b"\0\0"
    return (raw if order == "big" else raw[::-1]) + data


def noise(size, seed):
    """Byte casuali, con molte cifre, segni e spazi EBCDIC."""
    rng = random.Random(seed)
    pools = [range(0xF0, 0xFA), range(0xF0, 0xFA), range(0xF0, 0xFA), range(0xC0, 0xCA), range(0xD0, 0xDA), [0x40, 0x00, 0x4B, 0x60, 0x4E, 0x6B, 0x20], range(256)]
    return bytes(rng.choice(rng.choice(pools)) for _ in range(size))


def packed_noise(size, count, seed):
    """Numeri COMP-3 quasi sempre validi."""
    rng = random.Random(seed)
    out = b""
    for _ in range(count):
        digits = "".join(rng.choice("0123456789") for _ in range(size * 2 - 1))
        out += bytes.fromhex(digits + rng.choice("cdfcdfcdf0a"))
    return out


def fields(*pictures):
    return "       01  REC.\n" + "".join(f"           05  F{i}  {pic}.\n" for i, pic in enumerate(pictures))


CONTI = """
000100* TRACCIATO CONTI (INVENTATO)
000200 01  CONTO-REC.                                                   ANNA
000300     05  CONTO-ID          PIC 9(6).                              ANNA
000400     05  INTESTATARIO      PIC X(12).
000500     05  SALDO             PIC S9(7)V99 COMP-3.
000600     05  STATO             PIC X.
000700         88  ATTIVO        VALUE 'A'.
000800         88  CHIUSO        VALUES ARE 'C' 'X'.
000900     05  NUM-MOV           PIC 9(2).
001000     05  MOVIMENTI         OCCURS 0 TO 3 TIMES
001050                           DEPENDING ON NUM-MOV.
001100         10  CAUSALE       PIC X(3).
001200         10  IMPORTO       PIC S9(5)V99.
001300     05  CODA              PIC X(2).
"""


def conto(number, name, balance, movements, tail="OK", fill=False):
    data = t(f"{number:06d}") + t(name, 12) + p(balance, 5) + t("A") + t(f"{len(movements):02d}")
    for code, amount in movements:
        digits = f"{abs(amount):07d}"
        data += t(code) + t(digits[:-1]) + bytes([(0xD0 if amount < 0 else 0xC0) | int(digits[-1])])
    if fill:
        data += t(" " * 10 * (3 - len(movements)))
    return data + t(tail)


ROWS = [
    (1, "ANNA RIVA", 125000, [("BON", 5000), ("CAR", -1234)]),
    (2, "LUCA SERRA", -7550, []),
    (3, "MARTA CONTI", 0, [("ATM", 1), ("BON", 2), ("CAR", 9999999)]),
]
CONTI_FIXED = b"".join(conto(*row, fill=True) for row in ROWS)
CONTI_SHORT = [conto(*row) for row in ROWS]

SEGMENTI = """
       01  ANAGRAFICA.
           05  TIPO              PIC X(1).
           05  CHIAVE            PIC 9(4).
           05  DATI-CLIENTE.
               10  NOME          PIC X(10).
               10  NASCITA       PIC 9(8).
           05  DATI-CONTATTO     REDEFINES DATI-CLIENTE.
               10  TELEFONO      PIC X(12).
               10  PRIORITA      PIC S9(4) COMP.
"""
SEGMENTI_DATA = [
    t("C0001") + t("ANNA", 10) + t("19800101"),
    t("T0001") + t("02-555", 12) + b(-2, 2) + t("    "),
    t("Z0009") + t("?", 18),
    t("C0002") + t("LUCA", 10) + t("19751231"),
]

# Due blocchi di ridefinizioni: Cobrix accetta segmenti in uno solo.
DUE_BLOCCHI = SEGMENTI + """           05  FINE              PIC X(1).
           05  NOTA-A.
               10  TESTO-A       PIC X(2).
           05  NOTA-B            REDEFINES NOTA-A.
               10  TESTO-B       PIC X(1).
"""
BLOCCHI_VICINI = DUE_BLOCCHI.replace("           05  FINE              PIC X(1).\n", "")
SEGMENTI_NUMERICI = SEGMENTI.replace("PIC X(1)", "PIC 9(2)")

CASES = [
    # Tutti i formati numerici, su valori giusti e su byte a caso.
    ("display", fields("PIC 9(4)", "PIC S9(4)", "PIC 9(3)V99", "PIC S9(3)V99", "PIC 9(12)", "PIC S9(20)", "PIC X(5)"), {}, noise(55 * 300, 1)),
    ("display permissivo", fields("PIC 9(4)", "PIC S9(4)", "PIC S9(3)V99"), {"strict_sign_overpunching": "false"}, noise(13 * 300, 2)),
    ("null non riconosciuti", fields("PIC 9(2)", "PIC S9(2)V9", "PIC X(2)"), {"improved_null_detection": "false"}, noise(7 * 300, 3) + b"\0" * 7 + b"\x40" * 7),
    ("segno separato", fields("PIC S9(3) SIGN IS LEADING SEPARATE CHARACTER", "PIC S9(3)V9 SIGN TRAILING SEPARATE", "PIC S9(3) SIGN LEADING", "PIC -9(3)", "PIC 9(2)+"), {}, noise(19 * 300, 4)),
    ("punto scritto", fields("PIC 9(3).99", "PIC S9(3).99", "PIC 9(3),9", "PIC Z(3)9.99", "PIC ZZ9", "PIC Z(5)V99"), {}, noise(34 * 300, 5) + t("001.50-12.34 12,5  12.50  700123405")[:34]),
    ("posizioni P", fields("PIC 9(3)P(2)", "PIC S9(3)PP", "PIC VP(2)9(3)", "PIC SV9(3)", "PIC PPP99", "PIC SP(2)9(3)", "PIC 9(3)PPV"), {}, noise(20 * 300, 6)),
    ("posizioni P compatte", fields("PIC S9(3)P(2) COMP-3", "PIC SVP(2)9(3) COMP-3", "PIC VPP9(4) COMP-3", "PIC SPP9(3) COMP-3", "PIC S9(3)PP COMP", "PIC VP9(3) COMP"), {}, b"".join(packed_noise(2, 1, i) + packed_noise(2, 1, i + 1000) + packed_noise(3, 1, i + 2000) + packed_noise(2, 1, i + 3000) + b(i % 1000, 2) + b(i * 3 % 1000, 2) for i in range(200))),
    ("comp-3", fields(*(["PIC S9(5)V99 COMP-3"] * 2 + ["PIC 9(5) COMP-3"] * 2)), {}, b"".join(packed_noise(4, 2, i) + packed_noise(3, 2, i + 5000) for i in range(200))),
    ("comp-3 lunghi", fields("PIC S9(9) COMP-3", "PIC S9(10) COMP-3", "PIC S9(17) PACKED-DECIMAL", "PIC S9(18) COMPUTATIONAL-3", "PIC S9(25) COMP-3"), {}, b"".join(packed_noise(5, 1, i) + packed_noise(6, 1, i + 1) + packed_noise(9, 1, i + 2) + b"\x01" + packed_noise(9, 1, i + 3) + packed_noise(13, 1, i + 4) for i in range(200))),
    ("comp-3u", fields("PIC 9(3) COMP-3U", "PIC 9(4) COMP-3U", "PIC X(3) COMP-3U", "PIC 9(3)V9 COMP-3U"), {}, noise(9 * 50, 7) + b"".join(bytes.fromhex(f"{i:018d}") for i in range(98765, 987654321, 9876543))),
    ("binari", fields("PIC S9(4) COMP", "PIC 9(4) COMP", "PIC S9(8) BINARY", "PIC 9(8) COMP-4", "PIC 9(9) COMP", "PIC S9(18) COMP", "PIC 9(17) COMP", "PIC 9(18) COMP"), {}, noise(44 * 200, 8)),
    ("binari decimali", fields("PIC S9(2)V99 COMP", "PIC S9(7)V99 COMP-5", "PIC S9(3)V9(8) COMP", "PIC 9(20) COMP", "PIC S9(20)V99 COMP"), {}, b"".join(b(i * 97 % 9999 - 5000, 2) + b(i * 654321 % 999999999, 4) + b(i * 98765432 % 99999999999, 8) + b(i * 10**15, 9) + b(-i * 10**15, 10) for i in range(1, 200))),
    ("comp-9", fields("PIC 9(2) COMP-9", "PIC S9(2) COMP-9", "PIC S9(4) COMP-9", "PIC 9(6) COMP-9", "PIC S9(6)V99 COMP-9"), {}, noise(12 * 200, 9)[:0] + b"".join(bytes([i, 255 - i]) + b(i - 90, 2, "little") + b(i * 7777, 4, "little") + b(-i * 777, 4, "little") for i in range(1, 200))),
    ("virgola mobile", fields("COMP-1", "COMP-2"), {}, b"".join(bytes.fromhex(x) for x in ("42640000" "4264000000000000", "C1180000" "C118000000000000", "00000000" "0000000000000000", "3F199999" "3F1999999999999A", "46F42400" "4EDE0B6B3A763FFF"))),
    ("virgola mobile IEEE", fields("COMP-1", "USAGE IS COMP-2"), {"floating_point_format": "IEEE754"}, b"".join(struct.pack(">fd", x, x) for x in (1.5, -0.1, 1e20, 0.0))),
    ("virgola mobile little endian", fields("COMP-1", "COMP-2"), {"floating_point_format": "ibm_little_endian"}, bytes.fromhex("0000184100000000000018C1")),
    ("testo", fields("PIC X(6)", "PIC A(3)", "PIC N(3)", "PIC X(2) COMP", "PIC XXX"), {}, t(" AB C ") + t("abc") + "è€ ".encode("utf-16-be") + b"\x01\xff" + t("  z") + b"\0" * 6 + b"\0\0\0" + b"\0" * 6 + b"\0\0" + b"\x40" * 3),
    *[(f"testo {policy}", fields("PIC X(6)", "PIC X(3)"), {"string_trimming_policy": policy}, t(" AB C ") + b"\0\0\0" + t("      ") + t("abc")) for policy in ("none", "left", "right", "keep_all")],
    ("interi come testo", fields("PIC 9(4)", "PIC S9(4)", "PIC 9(3)V9", "PIC 9(4) COMP-3"), {"display_pic_always_string": "true"}, b"".join(noise(12, i) + p(i, 3) for i in range(100))),
    ("interi esatti", fields("PIC 9(4)", "PIC S9(4) COMP", "PIC 9(5) COMP-3"), {"strict_integral_precision": "true"}, b"".join(noise(4, i) + b(i - 50, 2) + p(i, 3) for i in range(100))),
    ("code page italiana", fields("PIC X(8)"), {"ebcdic_code_page": "cp1144"}, "è à ù €".encode("cp1140").ljust(8, b"\x40")),
    # Struttura del copybook.
    ("nomi e gruppi", """
       01  RADICE.
           05  GRUPPO-UNO.
               10  CAMPO:A       PIC X(2).
               10  CAMPO-B       PIC 9(2).
           05  FILLER            PIC X(1).
           05  FILLER.
               10  DENTRO        PIC X(1).
               10  FILLER        PIC X(1).
           05  FILLER.
               10  FILLER        PIC X(2).
           05  FILLER            OCCURS 2.
               10  VOCE          PIC 9.
           05  minuscolo         pic X(2).
""", {}, t("AB12_X_ZZ34mi") * 2),
    ("filler tenuti", fields("PIC X(1)") + "           05  FILLER PIC X(2).\n           05  FILLER PIC 9(1).\n           05  FILLER.\n               10  FILLER PIC X(1).\n", {"drop_value_fillers": "false"}, t("AbC1x")),
    ("gruppi filler scartati", fields("PIC X(1)") + "           05  FILLER.\n               10  G PIC X(1).\n           05  Z PIC X.\n", {"drop_group_fillers": "true"}, t("ABC")),
    ("radice conservata", CONTI, {"schema_retention_policy": "keep_original"}, CONTI_FIXED),
    ("due record 01", "       01  UNO.\n           05  A PIC X(2).\n       01  DUE.\n           05  B PIC 9(2).\n", {}, t("AB12CD34")),
    ("due record 01 conservati", "       01  UNO.\n           05  A PIC X(2).\n       01  DUE REDEFINES UNO.\n           05  B PIC 9(2).\n", {"schema_retention_policy": "keep_original"}, t("AB12CD34")),
    ("senza livello 01", "       05  A PIC X(2).\n       05  B.\n          10  C PIC 9(2).\n", {}, t("AB12CD34")),
    ("solo un campo", "       01  A PIC X(2).\n", {}, t("AB12")),
    ("usage di gruppo", "       01  R.\n           05  G COMP-3.\n               10  A PIC S9(3).\n               10  B PIC S9(3) COMP-3.\n               10  H.\n                   15  C PIC 9(3).\n", {}, (p(-12, 2) + p(7, 2) + t("123")) * 2),
    ("formato libero", "01 R.\n  05 A PIC X(2). 05 B\n PIC 9(2).\n", {"truncate_comments": "false"}, t("AB12")),
    ("margini diversi", "XX01 R.\nXX  05 A PIC X(2).  COMMENTO\n", {"comments_lbound": "2", "comments_ubound": "19"}, t("AB12")),
    ("valori e condizioni", fields("PIC 9(2) VALUE 10", "PIC X(3) VALUE 'A. B'", "PIC X(2) VALUE SPACES", "PIC S9(3) COMP-3 VALUE ZERO", "PIC X JUSTIFIED RIGHT", "PIC 9(2) BLANK WHEN ZERO", "VALUE 'X' PIC X"), {}, t("10A. xy") + p(5, 2) + t("J07X")),
    ("array semplici", fields("OCCURS 3 TIMES PIC 9(2)", "PIC X(1) OCCURS 2", "PIC S9(3) COMP-3 OCCURS 2 TIMES INDEXED BY I, J"), {}, t("010203AB") + p(1, 2) + p(-2, 2)),
    ("array annidati", "       01  R.\n           05  G OCCURS 2.\n               10  A PIC X.\n               10  H OCCURS 2 TIMES ASCENDING KEY IS K.\n                   15  K PIC 9.\n                   15  L PIC X OCCURS 2.\n", {}, t("A1xy2zwB3xy4zw")),
    # REDEFINES.
    ("redefines", "       01  R.\n           05  A PIC X(4).\n           05  B REDEFINES A PIC 9(2).\n           05  C REDEFINES A.\n               10  D PIC X(3).\n               10  E PIC X(3).\n           05  F PIC X.\n", {}, t("1234567" + "ABCDEFG")),
    ("redefines di array", "       01  R.\n           05  A PIC X(6).\n           05  B REDEFINES A OCCURS 3 PIC 9(2).\n           05  C REDEFINES B OCCURS 2.\n               10  D PIC X(3).\n           05  F PIC X.\n", {}, t("0102037" + "ABCDEFG")),
    ("redefines annidati", "       01  R.\n           05  G.\n               10  A PIC X(2).\n               10  B REDEFINES A PIC 9(2).\n           05  H REDEFINES G.\n               10  C PIC X.\n               10  D PIC X.\n               10  E PIC X.\n           05  F PIC X.\n", {}, t("12xF" + "34yG")),
    # OCCURS variabili.
    ("occurs variabile, spazio massimo", CONTI, {}, CONTI_FIXED),
    ("occurs variabile, record compatti", CONTI, {"variable_size_occurs": "true"}, b"".join(CONTI_SHORT)),
    ("occurs variabile, riempimento in fondo", CONTI, {"variable_size_occurs": "pad_record"}, b"".join(x.ljust(58, b"\x40") for x in CONTI_SHORT)),
    ("occurs variabile fuori limite", CONTI, {}, conto(9, "X", 1, [], fill=True)[:24] + t("07") + t("A" * 32)),
    ("occurs con minimo", "       01  R.\n           05  N PIC 9.\n           05  A PIC X OCCURS 1 TO 3 DEPENDING ON N.\n", {}, t("0abc1abc2abc3abc4abc") + t(" abc")),
    ("occurs con solo massimo", "       01  R.\n           05  N PIC S9(4) COMP.\n           05  A PIC X OCCURS 3 DEPENDING ON N.\n", {}, b"".join(b(i, 2) + t("abc") for i in range(-1, 5))),
    ("contatore in minuscolo", "       01  R.\n           05  N PIC 9.\n           05  A PIC X OCCURS 1 TO 3 DEPENDING ON n.\n", {}, t("1abc2abc")),
    ("occurs variabili annidati", "       01  R.\n           05  N PIC 9.\n           05  G OCCURS 0 TO 2 DEPENDING ON N.\n               10  M PIC 9.\n               10  A PIC X(2) OCCURS 0 TO 2 DEPENDING ON M.\n           05  Z PIC X.\n", {"variable_size_occurs": "shift_record"}, t("21aa2bbccZ" + "0Y" + "10X" + "12ddeeW")),
    ("occurs variabile e redefines compatti", "       01  R.\n           05  N PIC 9.\n           05  A PIC X OCCURS 0 TO 4 DEPENDING ON N.\n           05  B PIC X(3).\n           05  C REDEFINES B PIC 9(2).\n           05  D PIC X.\n", {"variable_size_occurs": "true"}, t("2ab123D" + "0456E" + "4abcd789F")),
    # Formati di record.
    ("V little endian", CONTI, {"record_format": "V"}, b"".join(rdw(x, "little") for x in CONTI_SHORT)),
    ("V big endian con intestazione", CONTI, {"record_format": "V", "is_rdw_big_endian": "true", "is_rdw_part_of_record_length": "true", "variable_size_occurs": "true"}, b"".join(rdw(x, "big", 4) for x in CONTI_SHORT)),
    ("V con correzione", CONTI, {"record_format": "V", "is_rdw_big_endian": "true", "rdw_adjustment": "-4", "variable_size_occurs": "true"}, b"".join(rdw(x, "big", 4) for x in CONTI_SHORT)),
    ("V lunghezza in fondo", "       01  R.\n           05  A PIC X(5).\n           05  B PIC 9(2).\n", {"record_format": "V", "is_rdw_big_endian": "true"}, b"\0\0\0\x07" + t("ABCDE12") + b"\0\0\0\x03" + t("xyz") + b"\0\0\0\x06" + t("ABCDE1")),
    ("V tagliato", "       01  R.\n           05  A PIC X(5).\n           05  B PIC 9(2).\n", {"record_format": "V", "is_rdw_big_endian": "true"}, rdw(t("ABCDE12")) + rdw(t("ABCDE12"))[:8]),
    ("VB", CONTI, {"record_format": "VB", "is_bdw_big_endian": "true", "is_rdw_big_endian": "true", "variable_size_occurs": "true"}, bdw(rdw(CONTI_SHORT[0]) + rdw(CONTI_SHORT[1])) + bdw(rdw(CONTI_SHORT[2]))),
    ("VB con intestazioni", CONTI, {"record_format": "VB", "is_bdw_big_endian": "true", "is_rdw_big_endian": "true", "bdw_adjustment": "-4", "rdw_adjustment": "-4", "variable_size_occurs": "true"}, bdw(rdw(CONTI_SHORT[0], "big", 4) + rdw(CONTI_SHORT[1], "big", 4), "big", 4) + bdw(rdw(CONTI_SHORT[2], "big", 4), "big", 4)),
    ("VB little endian", CONTI, {"record_format": "VB", "variable_size_occurs": "true"}, bdw(rdw(CONTI_SHORT[0], "little") + rdw(CONTI_SHORT[1], "little"), "little")),
    ("VB esteso", CONTI, {"record_format": "VB", "is_bdw_big_endian": "true", "is_rdw_big_endian": "true", "variable_size_occurs": "true"}, b"\x80\0" + len(rdw(CONTI_SHORT[0])).to_bytes(2, "big") + rdw(CONTI_SHORT[0])),
    ("FB con intestazioni", CONTI, {"record_format": "FB", "is_bdw_big_endian": "true"}, bdw(CONTI_FIXED[:116]) + bdw(CONTI_FIXED[116:])),
    ("FB a lunghezza nota", CONTI, {"record_format": "FB", "block_length": "116"}, CONTI_FIXED),
    ("FB a numero noto", CONTI, {"record_format": "FB", "records_per_block": "2"}, CONTI_FIXED),
    ("record più lungo del copybook", fields("PIC X(2)"), {"record_length": "5"}, t("AB___CD___")),
    ("campo lunghezza", "       01  R.\n           05  A PIC X(2).\n           05  LUNG PIC S9(4) COMP.\n           05  B PIC X(6).\n", {"record_length_field": "LUNG"}, t("A1") + b(10, 2) + t("abcdef") + t("A2") + b(6, 2) + t("xy") + t("A3") + b(4, 2)),
    ("campo lunghezza corretto", "       01  R.\n           05  T.\n               10  LUNG-REC PIC 9(3).\n           05  B PIC X(6).\n", {"record_length_field": "LUNG-REC", "rdw_adjustment": "3"}, t("006abcdef" + "002xy" + "004abcd")),
    # Segmenti.
    ("segmenti", SEGMENTI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "DATI-CLIENTE => C", "redefine-segment-id-map:1": "DATI-CONTATTO => T,U"}, b"".join(SEGMENTI_DATA) ),
    ("segmenti in record variabili", SEGMENTI, {"record_format": "V", "segment_field": "TIPO", "redefine_segment_id_map:0": "DATI-CLIENTE => C", "redefine_segment_id_map:1": "DATI-CONTATTO => T"}, b"".join(rdw(x, "little") for x in SEGMENTI_DATA)),
    ("segmenti con campo numerico", SEGMENTI_NUMERICI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "DATI-CLIENTE => 1", "redefine-segment-id-map:1": "DATI-CONTATTO => 2,30"}, b"".join(t(kind) + x[1:] for kind, x in zip(["01", "02", "30", " 1"], SEGMENTI_DATA))),
    ("segmenti solo nel secondo blocco", DUE_BLOCCHI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "NOTA-A => C", "redefine-segment-id-map:1": "NOTA-B => T"}, b"".join(x + t("FXY") for x in SEGMENTI_DATA)),
    ("filtro segmenti", SEGMENTI, {"segment_field": "TIPO", "segment_filter": "C,Z"}, b"".join(SEGMENTI_DATA)),
    ("numero di record", SEGMENTI, {"record_format": "V", "segment_field": "TIPO", "segment_filter": "C", "generate_record_id": "true"}, b"".join(rdw(x, "little") for x in SEGMENTI_DATA)),
    ("numero di record fissi", fields("PIC X(4)"), {"generate_record_id": "true"}, t("ABCDEFGHIJ")),
    # Copybook sbagliati o non gestiti: anche Spark Lab deve rifiutarli.
    *[(f"errore: {pic}", fields(pic), {}, t(" " * 20)) for pic in (
        "PIC 9(4", "PIC x(2)", "PIC s9(2)v9", "PIC S9(3) comp-3", "PIC X(2)9", "PIC S9(3) COMP-1", "PIC 9(3) COMP-6", "PIC X(3) COMP-3", "PIC S9(3).9 COMP", "PIC S9(3) SIGN LEADING SEPARATE COMP-3",
        "PIC 9(3)V9(19)", "PIC 9(30)V9(9)", "PIC X(0)", "PIC 9(3) PIC 9", "PIC IS 9(3)", "PIC X SIGN LEADING", "PIC S9(3) REDEFINES ALTRO", "PIC Z(3)PZ", "PIC S")],
    ("errore: manca il punto", "       01  R.\n           05  A PIC X(2)\n           05  B PIC X(2).\n", {}, t("ABCD")),
    ("errore: contatore dopo", "       01  R.\n           05  A PIC X OCCURS 1 TO 3 DEPENDING ON N.\n           05  N PIC 9.\n", {}, t("abc1")),
    ("errore: contatore decimale", "       01  R.\n           05  N PIC 9V9.\n           05  A PIC X OCCURS 1 TO 3 DEPENDING ON N.\n", {}, t("10abc")),
    ("errore: redefines lontano", "       01  R.\n           05  A PIC X.\n           05  B PIC X.\n           05  C REDEFINES A PIC X.\n", {}, t("AB")),
    ("errore: campo dentro un campo", "       01  R.\n           05  A PIC X.\n               10  B PIC X.\n", {}, t("AB")),
    ("errore: livello", "       01  R.\n           77  A PIC X.\n", {}, t("AB")),
    ("errore: livello a una cifra", "       1  R.\n           5  A PIC X.\n", {}, t("AB")),
    ("errore: rinomine", fields("PIC X(1)", "PIC X(1)") + "       66  TUTTO RENAMES F0 THRU F1.\n", {}, t("AB")),
    ("errore: oltre la colonna 72", fields("OCCURS 3 TIMES" + " " * 35 + "PIC X(1)"), {}, t("ABC")),
    ("errore: V sbagliato", CONTI, {"record_format": "V"}, b"\0\0\0\0" + CONTI_FIXED),
    ("errore: file non multiplo", fields("PIC X(4)"), {}, t("ABCDEF")),
    ("errore: solo filler", "       01  R.\n           05  FILLER PIC X.\n", {}, t("AB")),
    ("errore: segmenti in due blocchi", DUE_BLOCCHI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "DATI-CLIENTE => C", "redefine-segment-id-map:1": "NOTA-A => T"}, b"".join(x + t("FXY") for x in SEGMENTI_DATA)),
    ("errore: segmenti in due blocchi vicini", BLOCCHI_VICINI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "DATI-CLIENTE => C", "redefine-segment-id-map:1": "NOTA-A => T"}, b"".join(x + t("XY") for x in SEGMENTI_DATA)),
    ("errore: segmento inesistente", SEGMENTI, {"segment_field": "TIPO", "redefine-segment-id-map:0": "ALTRO => C"}, b"".join(SEGMENTI_DATA)),
]


def plain(value):
    """Valori come testo, per confrontarli senza dipendere dai tipi."""
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, (bytes, bytearray)):
        return value.hex().upper()
    if isinstance(value, Decimal):
        return format(value, "f")
    return repr(value) if isinstance(value, float) else str(value)


def reason(error):
    """La causa più interna di un errore Java."""
    cause = getattr(error, "java_exception", None)
    if cause is None:
        return str(error).split("\n")[0][:300]
    while cause.getCause() is not None:
        cause = cause.getCause()
    return str(cause.getMessage()).split("\n")[0][:300]


def main():
    from pyspark.sql import SparkSession

    spark = SparkSession.builder.master("local[1]").config("spark.ui.enabled", "false").config("spark.jars", sys.argv[1]).config("spark.sql.ansi.enabled", "false").getOrCreate()
    spark.sparkContext.setLogLevel("OFF")
    folder = Path(tempfile.mkdtemp())

    def read(copybook, options, data):
        (folder / "c.cpy").write_text(copybook)
        (folder / "d.ebc").write_bytes(data)
        frame = spark.read.format("cobol").options(copybook=f"file://{folder}/c.cpy", **options).load(f"{folder}/d.ebc")
        return frame.schema.simpleString(), [plain(row) for row in frame.collect()]

    pages = {}
    for page in CODE_PAGES:
        _, rows = read(fields("PIC X"), {"ebcdic_code_page": page, "string_trimming_policy": "keep_all"}, bytes(range(256)))
        pages[page] = "".join(row[0] for row in rows)
        assert len(pages[page]) == 256, page
    (HERE / "../src/cobol/code-pages.json").write_text(json.dumps(pages, indent=2) + "\n")

    results = []
    for name, copybook, options, data in CASES:
        case = {"name": name, "copybook": copybook, "options": options, "data": data.hex()}
        try:
            case["schema"], case["rows"] = read(copybook, options, data)
        except Exception as error:  # noqa: BLE001 - interessa solo che Cobrix rifiuti il caso
            case["error"] = reason(error).replace(str(folder), "")
        if ("error" in case) != name.startswith("errore"):
            print("ATTENZIONE", name, case.get("error", "nessun errore"), file=sys.stderr)
        results.append(case)
    (HERE / "expected.json").write_text("[\n" + ",\n".join(json.dumps(case, ensure_ascii=False) for case in results) + "\n]\n")
    print(f"{len(results)} casi, {len(pages)} code page")


main()
