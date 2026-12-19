"""Builds the PPG Program Upload Template and the completed example (.xlsx, opens in Google Sheets and Excel).

The column headings, settings labels and allowed values here must match coach/sheetupload.js exactly.
Usage: python3 make_templates.py <exercises.json> <out_dir>
  exercises.json: [{"name", "muscle", "kind"}] — the gym's exercise list, for the Exercises tab and the dropdown.
"""
import json, sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.comments import Comment
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter

ORANGE, INK, MUTED = "F07521", "1D1E20", "5A5D62"
FILL = {
    "set": PatternFill("solid", fgColor="FDE7D6"), "input": PatternFill("solid", fgColor="FFF8E1"),
    "day": PatternFill("solid", fgColor="DCE9F7"), "ex": PatternFill("solid", fgColor="FBD9BF"),
    "opt": PatternFill("solid", fgColor="E9EAEC"), "fmt": PatternFill("solid", fgColor="E3F1E3"),
    "week": PatternFill("solid", fgColor="FFF1C2"), "wn": PatternFill("solid", fgColor="F6F0FF"),
}
THIN = Side(style="thin", color="C3C5C8")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")
MAX_WEEKS, DATA_ROWS = 16, 150

# (heading, section, width, help) — headings are what the upload reads (a * is ignored by it)
COLUMNS = [
    ("Day *", "day", 7, "Required. The workout day number: 1, 2, 3… Every exercise row needs one. Rows for the same day go together, in the order the client does them."),
    ("Day Name", "day", 16, "Optional. e.g. Lower A, Upper, Conditioning. Fill it on the first row of the day (later rows of that day can stay blank). Blank = “Day 1”, “Day 2”…"),
    ("Weekday", "day", 10, "Optional. Mon, Tue, Wed, Thu, Fri, Sat or Sun: the usual day for this workout when Schedule is “Days of the week”. Blank = the app spreads the days out. You can still pick the dates when you assign the program."),
    ("Day Warm-up", "day", 26, "Optional. The day’s general warm-up the client reads before starting (e.g. 5 min bike, 10 glute bridges). First row of the day only."),
    ("Day Cool-down", "day", 22, "Optional. Shown after the last exercise. First row of the day only."),
    ("Day Note", "day", 24, "Optional. A note shown at the top of the workout. First row of the day only. **bold** works."),
    ("Group", "ex", 7, "Optional. Supersets and circuits: put the same letter (A, B…) on exercises done back to back, on neighbouring rows. 2 exercises = superset, 3 or more = circuit. Blank = a regular exercise."),
    ("Exercise *", "ex", 30, "Required. Use the exact name from the Exercises tab (pick from the dropdown or type it). A name that isn’t in the list is flagged on upload; you can match it to an existing exercise there or add it as new."),
    ("Rest", "ex", 8, "Optional. Rest after each set as m:ss (2:00) or seconds (90). For a superset or circuit, put it on the group’s last exercise: it’s the rest after each round."),
    ("Coaching Cues", "ex", 34, "Optional. Cues the client sees with the exercise every week. **bold** works."),
    ("Video Link", "opt", 22, "Optional. A YouTube link that plays in the client’s exercise guide. Blank = the exercise’s own video, if it has one."),
    ("Warm-up Sets", "opt", 10, "Optional. Yes = the app adds warm-up sets before this lift, worked out from the working weight. Blank or No = none."),
    ("Warm-up Scheme", "opt", 20, "Optional, for this lift only. e.g. start 95 · 95x5, 135x3, 185x1 · bar x5, 50%x5, 75%x3 · 3 sets of 5 · none. Blank = the gym default (Gym settings). Filling it in also turns Warm-up Sets on."),
    ("Records", "opt", 16, "Optional. What the client logs. Blank = the exercise’s usual (most lifts: Weight, Reps). Otherwise a list from: Weight, Band Colour, Reps, Time, Distance, Height (e.g. “Weight, Distance” for a carry)."),
    ("Format", "fmt", 10, "Optional. Regular (blank), EMOM or Intervals."),
    ("Every / Work", "fmt", 9, "EMOM: start a set every m:ss (default 1:00). Intervals: work time (default 0:40). Leave blank for Regular."),
    ("Interval Rest", "fmt", 9, "Intervals only: rest between work periods (default 0:20)."),
    ("Rounds", "fmt", 7, "EMOM or Intervals: number of rounds (defaults 10 / 8)."),
] + [(f"Week {w}", "week", 18, f"What to do in week {w}, in the app’s shorthand (see the Shorthand tab), e.g. 3x5 @75%. Blank = not done that week.") for w in range(1, MAX_WEEKS + 1)]
SETTINGS = [
    ("Program Name *", "Required. The name coaches see in Saved programs (clients see it too)."),
    ("Weeks", "Optional. How many weeks (1–16). Blank = up to the last week column you filled in."),
    ("Schedule", "Days of the week = each day has its weekday (or is spread out). In order, any day = the client does Day 1, 2, 3… whenever they train."),
    ("Start Date", "Optional. Usually leave blank for a saved program: you pick the dates when you assign it to a client."),
]
HDR = len(SETTINGS) + 2  # heading row (1-based): settings rows, a blank row, then the headings


def col_of(name):
    return next(i for i, c in enumerate(COLUMNS, 1) if c[0].rstrip(" *") == name)


def program_sheet(wb, ex_count, rows=None, settings=None, week_notes=None):
    ws = wb.active; ws.title = "Program"
    ws.sheet_properties.tabColor = ORANGE
    for i, (label, tip) in enumerate(SETTINGS, 1):
        a, b = ws.cell(i, 1, label), ws.cell(i, 2, (settings or {}).get(label.rstrip(" *"), ""))
        a.font, a.fill, a.border = Font(bold=True, color=INK), FILL["set"], BOX
        b.fill, b.border, b.number_format = FILL["input"], BOX, "@"
        a.comment = Comment(tip, "PPG")
        ws.merge_cells(start_row=i, start_column=2, end_row=i, end_column=6)
        ws.cell(i, 7, tip).font = Font(italic=True, color=MUTED, size=9)
    ws.cell(4, 2).number_format = "yyyy-mm-dd"
    for c, (h, sec, width, tip) in enumerate(COLUMNS, 1):
        cell = ws.cell(HDR, c, h)
        cell.font, cell.fill, cell.border = Font(bold=True, color=INK), FILL[sec], BOX
        cell.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center")
        cell.comment = Comment(tip, "PPG"); cell.comment.width, cell.comment.height = 300, 160
        ws.column_dimensions[get_column_letter(c)].width = width
    ws.row_dimensions[HDR].height = 32
    # Week Notes row (optional): a note per week, shown to the client on that week's first workout
    wn = HDR + 1
    ws.cell(wn, 1, "Week Notes").font = Font(bold=True, italic=True, color=MUTED)
    ws.cell(wn, col_of("Exercise"), "(optional: a note per week, e.g. “Deload week”)").font = Font(italic=True, color=MUTED, size=9)
    for c in range(1, len(COLUMNS) + 1):
        ws.cell(wn, c).fill, ws.cell(wn, c).border = FILL["wn"], BOX
    for w, txt in (week_notes or {}).items():
        ws.cell(wn, col_of(f"Week {w}"), txt)
    first, last = wn + 1, wn + DATA_ROWS
    text_cols = [c for c, (h, *_r) in enumerate(COLUMNS, 1) if h.rstrip(" *") != "Day"]
    for r in range(wn, last + 1):
        for c in range(1, len(COLUMNS) + 1):
            cell = ws.cell(r, c); cell.border = BOX; cell.alignment = WRAP
            if c in text_cols: cell.number_format = "@"  # stay text: 2:00 must not turn into a clock time
    for r, row in enumerate(rows or [], first):
        for k, v in row.items():
            ws.cell(r, col_of(k), v)
    ws.freeze_panes = ws.cell(HDR + 1, col_of("Exercise") + 1)
    # dropdowns and checks
    rng = lambda name: f"{get_column_letter(col_of(name))}{first}:{get_column_letter(col_of(name))}{last}"
    def dv(rule, cells, prompt, err, **kw):
        d = DataValidation(allow_blank=True, showInputMessage=True, showErrorMessage=True, promptTitle=cells.split(":")[0], prompt=prompt, errorTitle="Check this value", error=err, **kw)
        d.type = rule["type"]
        for k, v in rule.items():
            if k != "type": setattr(d, k, v)
        ws.add_data_validation(d); d.add(cells); return d
    dv({"type": "whole", "operator": "between", "formula1": "1", "formula2": "14"}, rng("Day"), "Day number 1–14", "Day must be a whole number from 1 to 14.")
    dv({"type": "list", "formula1": '"Mon,Tue,Wed,Thu,Fri,Sat,Sun"'}, rng("Weekday"), "Mon … Sun, or blank", "Pick a day of the week from the list.")
    dv({"type": "list", "formula1": '"A,B,C,D,E,F,G,H"'}, rng("Group"), "Same letter = done back to back", "Use a single letter A–H.", errorStyle="warning")
    dv({"type": "list", "formula1": f"Exercises!$A$2:$A${ex_count + 1}"}, rng("Exercise"), "Pick from the list or type the exact name", "That name isn’t in the Exercises tab. You can keep it: the upload will ask you to match it or add it as a new exercise.", errorStyle="warning")
    dv({"type": "list", "formula1": '"Yes,No"'}, rng("Warm-up Sets"), "Yes = add warm-up sets", "Yes or No.")
    dv({"type": "list", "formula1": f"Lists!$A$2:$A${len(RECORD_CHOICES) + 1}"}, rng("Records"), "Blank = the exercise’s usual", "You can type your own combination of Weight, Band Colour, Reps, Time, Distance, Height.", errorStyle="warning")
    dv({"type": "list", "formula1": '"Regular,EMOM,Intervals"'}, rng("Format"), "Regular, EMOM or Intervals", "Pick Regular, EMOM or Intervals.")
    dv({"type": "whole", "operator": "between", "formula1": "1", "formula2": "99"}, rng("Rounds"), "Number of rounds", "Rounds must be a whole number.")
    d = DataValidation(type="list", formula1="Lists!$B$2:$B$3", allow_blank=True); ws.add_data_validation(d); d.add("B3")
    d = DataValidation(type="whole", operator="between", formula1="1", formula2="16", allow_blank=True, showErrorMessage=True, error="Weeks must be 1–16."); ws.add_data_validation(d); d.add("B2")
    return ws


RECORD_CHOICES = ["Weight, Reps", "Reps", "Time", "Weight, Time", "Distance", "Weight, Distance", "Distance, Time", "Band Colour, Reps", "Height, Reps"]


def lists_sheet(wb):
    ws = wb.create_sheet("Lists")
    ws.cell(1, 1, "Records choices"); ws.cell(1, 2, "Schedule choices")
    for r, v in enumerate(RECORD_CHOICES, 2): ws.cell(r, 1, v)
    ws.cell(2, 2, "Days of the week"); ws.cell(3, 2, "In order, any day")
    ws.sheet_state = "hidden"


def exercises_sheet(wb, exercises):
    ws = wb.create_sheet("Exercises")
    for c, h in enumerate(["Exercise name (use exactly)", "Muscle / category", "Equipment"], 1):
        cell = ws.cell(1, c, h); cell.font, cell.fill = Font(bold=True), FILL["ex"]
    for r, e in enumerate(exercises, 2):
        ws.cell(r, 1, e["name"]); ws.cell(r, 2, e.get("muscle", "")); ws.cell(r, 3, e.get("kind", ""))
    ws.column_dimensions["A"].width, ws.column_dimensions["B"].width, ws.column_dimensions["C"].width = 46, 18, 14
    ws.freeze_panes = "A2"; ws.auto_filter.ref = f"A1:C{len(exercises) + 1}"
    ws.sheet_properties.tabColor = "8A8D91"


SHORTHAND = [
    ("What you want", "Type in the week cell", "How the app reads it"),
    ("Sets × reps at a % of the client’s max", "3x5 @75%", "3 sets of 5; weight worked out from their max, rounded up to 5 lb"),
    ("Top set, then back-off sets", "1x5 @80% (top set), 3x5 @72.5%", "Separate parts with a comma. Text in ( ) is a label on that part"),
    ("Rep range at an effort", "3x8-10 @RPE8", "Also @RIR2. The client picks the weight"),
    ("Fixed weight", "4x6 @135   or   4x6 @60kg", "lb unless kg is written"),
    ("Bodyweight", "3x10 @bw", "Or just 3x10"),
    ("As many reps as possible", "3xAMRAP @70%   or   1x5+ @75%", "5+ = at least 5, then as many as possible"),
    ("Timed sets", "3x30s   or   3x2min", "Seconds or minutes"),
    ("Distance", "3x40yd @70", "yd, m, ft, mi, km; optional weight"),
    ("Max reps in a time window", "AMRAP 60s @135", ""),
    ("Per side", "3x8/side   3x10/leg   3x12 each arm", ""),
    ("Tempo / pause", "3x5 @70%, tempo 3-1-1   or   3x5 @70%, pause 2s", "Put it after a comma"),
    ("Back-off from today’s top set", "1x3 @RPE8, 3x3 @90% of top", "% of the heaviest set they logged today"),
    ("Build to a heavy set", "build to a heavy triple", "Also: work up to a 3RM / heavy single / double"),
    ("Band", "3x12 @red band", "Bands are in Gym settings"),
    ("Not this week", "(leave blank)", "Also skip, off, none, -"),
    ("Anything else", "Walk 10 min, easy pace", "Shown to the client word for word; they log their own sets. The upload lists these cells so you can check them"),
    ("", "", ""),
    ("Warm-ups", "", ""),
    ("Lift warm-up sets (worked out by the app)", "Warm-up Sets = Yes", "Uses the gym default (Gym settings → Warm-up sets)"),
    ("A lift’s own warm-up", "Warm-up Scheme: 95x5, 135x3   ·   bar x5, 50%x5, 75%x3   ·   start 95   ·   3 sets of 5   ·   none", "Fills in warm-up sets for that lift"),
    ("The day’s general warm-up", "Day Warm-up: 5 min bike, 10 glute bridges", "Text the client reads before the first exercise"),
    ("Warm-up written in a week cell", "Warm-up: 4x5, then 3x5 @75%", "Works, but the Warm-up Sets / Scheme columns are clearer"),
]
STEPS = [
    "PPG Program Upload Template",
    "",
    "1. Fill in the Program tab only. Keep the headings and the settings labels exactly as they are (don’t rename, merge or move them).",
    "2. Program Name goes in B1. Weeks, Schedule and Start Date are optional.",
    "3. One row per exercise, in the order the client does them. Day * and Exercise * are required on every exercise row.",
    "4. Fill the day details (Day Name, Weekday, Day Warm-up, Day Cool-down, Day Note) on the first row of each day.",
    "5. Write each week’s prescription in its Week column using the shorthand (Shorthand tab). Blank = not that week.",
    "6. Supersets / circuits: give back-to-back exercises the same Group letter on neighbouring rows. Put the rest on the group’s last exercise.",
    "7. Hover over any heading to see what it’s for. Yellow cells in rows 1–4 are the settings.",
    "",
    "Upload: Power Plant Coach → Saved programs → Upload program → pick the file.",
    "  • Google Sheets: File → Download → Microsoft Excel (.xlsx), or Comma-separated values (.csv) while the Program tab is open.",
    "  • Excel: save as .xlsx (or File → Save As → CSV UTF-8 while the Program tab is open).",
    "  • .xlsx uploads read the tab named “Program”. A .csv holds only one tab, so download it from the Program tab.",
    "The app shows a preview, lists anything to fix, and only saves when you press Create saved program.",
    "",
    "The upload creates a saved program. Assign it to clients from Saved programs or a client’s page, as usual.",
    "Up to 16 weeks and 14 days. Supersets/circuits, EMOM and intervals, tempo and pauses, warm-ups, cues, video links and records are all supported.",
]


def guide_sheets(wb):
    ws = wb.create_sheet("How to fill in", 0)
    for r, t in enumerate(STEPS, 1):
        c = ws.cell(r, 1, t); c.alignment = Alignment(wrap_text=True, vertical="top")
        if r == 1: c.font = Font(bold=True, size=16, color=ORANGE)
    ws.column_dimensions["A"].width = 120
    ws.sheet_properties.tabColor = INK
    sh = wb.create_sheet("Shorthand", 2)
    for r, row in enumerate(SHORTHAND, 1):
        for c, v in enumerate(row, 1):
            cell = sh.cell(r, c, v); cell.alignment = WRAP
            if r == 1 or row[0] == "Warm-ups": cell.font, cell.fill = Font(bold=True), FILL["week"]
    for col, w in zip("ABC", (38, 52, 62)): sh.column_dimensions[col].width = w
    sh.freeze_panes = "A2"
    wb.active = 1


EXAMPLE_SETTINGS = {"Program Name": "PPG Example – Strength Foundations", "Weeks": "4", "Schedule": "Days of the week", "Start Date": ""}
EXAMPLE_WEEK_NOTES = {1: "Week 1: find your working weights. Leave 2 reps in the tank on every set.", 4: "Deload week: lighter weights, crisp reps. Recover for the next block."}
EXAMPLE_ROWS = [
    {"Day": 1, "Day Name": "Lower", "Weekday": "Mon", "Day Warm-up": "5 min bike, 10 bodyweight squats, 10 glute bridges, 10 leg swings/side", "Day Cool-down": "Couch stretch 1 min/side", "Day Note": "Brace hard on every squat rep.",
     "Exercise": "Barbell Back Squat", "Rest": "3:00", "Coaching Cues": "Big breath and brace before each rep. **Drive** up through mid-foot.", "Warm-up Sets": "Yes",
     "Week 1": "1x5 @75% (top set), 3x5 @70%", "Week 2": "1x5 @77.5% (top set), 3x5 @72.5%", "Week 3": "1x3 @82.5% (top set), 3x5 @75%", "Week 4": "3x5 @65%"},
    {"Day": 1, "Exercise": "Romanian Deadlift", "Rest": "2:00", "Coaching Cues": "Soft knees, push the hips back, bar stays close.", "Warm-up Scheme": "95x5, 135x3",
     "Week 1": "3x8 @RPE7, tempo 3-1-1", "Week 2": "3x8 @RPE7.5, tempo 3-1-1", "Week 3": "3x6 @RPE8, tempo 3-1-1", "Week 4": "2x8 @RPE6"},
    {"Day": 1, "Group": "A", "Exercise": "Bulgarian Split Squat", "Video Link": "https://www.youtube.com/watch?v=mTQ_m34NCoA",
     "Week 1": "3x8/leg @RPE7", "Week 2": "3x10/leg @RPE7", "Week 3": "3x10/leg @RPE8", "Week 4": "2x8/leg @RPE6"},
    {"Day": 1, "Group": "A", "Exercise": "Plank", "Rest": "1:30", "Coaching Cues": "Squeeze glutes, ribs down.",
     "Week 1": "3x30s", "Week 2": "3x40s", "Week 3": "3x45s", "Week 4": "2x30s"},
    {"Day": 2, "Day Name": "Upper", "Weekday": "Wed", "Day Warm-up": "Band pull-aparts x15, wall slides x10, 10 push-ups",
     "Exercise": "Barbell Bench Press", "Rest": "2:30", "Coaching Cues": "Shoulder blades pinned, feet planted.", "Warm-up Sets": "Yes",
     "Week 1": "3x5 @75%", "Week 2": "3x5 @77.5%", "Week 3": "1x3 @85% (top set), 3x3 @90% of top", "Week 4": "3x5 @65%"},
    {"Day": 2, "Exercise": "Pull-up", "Rest": "2:00", "Coaching Cues": "Full hang at the bottom, chin over the bar.", "Records": "Reps",
     "Week 1": "3xAMRAP", "Week 2": "3xAMRAP", "Week 3": "4xAMRAP", "Week 4": "2x5"},
    {"Day": 2, "Group": "B", "Exercise": "Dumbbell Lateral Raise", "Week 1": "3x12-15 @RPE8", "Week 2": "3x12-15 @RPE8", "Week 3": "3x12-15 @RPE9", "Week 4": "2x12 @RPE7"},
    {"Day": 2, "Group": "B", "Exercise": "Face Pull", "Week 1": "3x15", "Week 2": "3x15", "Week 3": "3x15", "Week 4": "2x15"},
    {"Day": 2, "Group": "B", "Exercise": "Hammer Curl", "Rest": "1:00", "Week 1": "3x10-12", "Week 2": "3x10-12", "Week 3": "3x10-12", "Week 4": "2x10"},
    {"Day": 2, "Exercise": "Kettlebell Swing", "Format": "EMOM", "Every / Work": "1:00", "Rounds": "10", "Coaching Cues": "Snap the hips, float the bell.",
     "Week 1": "10x10 @53", "Week 2": "10x12 @53", "Week 3": "10x15 @53", "Week 4": "8x10 @53"},
    {"Day": 3, "Day Name": "Full Body + Conditioning", "Weekday": "Fri", "Day Warm-up": "Row 3 min easy, 10 cat/cow, 10 hip hinges with PVC", "Day Cool-down": "Easy walk 5 min",
     "Exercise": "Deadlift", "Rest": "3:00", "Warm-up Scheme": "bar x5, 50%x5, 75%x3",
     "Week 1": "1x5 @75%, 2x5 @70%", "Week 2": "build to a heavy triple", "Week 3": "1x3 @85%, 2x3 @80%", "Week 4": "2x5 @65%"},
    {"Day": 3, "Exercise": "Overhead Press", "Rest": "2:00", "Warm-up Sets": "Yes", "Week 1": "3x6-8 @RPE7", "Week 2": "3x6-8 @RPE8", "Week 3": "4x6 @RPE8", "Week 4": "2x8 @RPE6"},
    {"Day": 3, "Exercise": "Farmer Carry", "Rest": "1:30", "Records": "Weight, Distance", "Coaching Cues": "Tall posture, short quick steps.",
     "Week 1": "3x40yd @70", "Week 2": "3x40yd @80", "Week 3": "4x40yd @80", "Week 4": "2x40yd @60"},
    {"Day": 3, "Exercise": "Rowing Machine", "Format": "Intervals", "Every / Work": "0:40", "Interval Rest": "0:20", "Rounds": "8",
     "Week 1": "8x40s", "Week 2": "8x40s", "Week 3": "10x40s", "Week 4": "6x40s"},
]


def build(exercises, out, example):
    wb = Workbook()
    if example:
        program_sheet(wb, len(exercises), EXAMPLE_ROWS, EXAMPLE_SETTINGS, EXAMPLE_WEEK_NOTES)
    else:
        program_sheet(wb, len(exercises), settings={"Schedule": "Days of the week"})
    exercises_sheet(wb, exercises)
    lists_sheet(wb)
    guide_sheets(wb)
    wb.save(out)


if __name__ == "__main__":
    ex = json.load(open(sys.argv[1]))
    out = sys.argv[2].rstrip("/")
    build(ex, f"{out}/PPG-Program-Upload-Template.xlsx", False)
    build(ex, f"{out}/PPG-Program-Upload-Example.xlsx", True)
    print("ok", len(ex), "exercises")
