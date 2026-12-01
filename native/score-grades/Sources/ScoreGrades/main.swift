import Foundation
import SwiftSoup

private struct TranscriptCourse: Encodable {
    let index: String?
    let term: String
    let code: String
    let name: String
    let credits: Double?
    let grade: String
    let passed: Bool
    let remark: String
}

private func label(_ element: Element) throws -> String {
    // SwiftSoup first applies the HTML text rules. Collapse the remaining
    // whitespace by grapheme so a space with a combining mark acts as one separator.
    var text = ""
    var pendingSpace = false
    for character in try element.text() {
        if character.isWhitespace {
            pendingSpace = !text.isEmpty
            continue
        }
        if pendingSpace { text.append(" ") }
        text.append(character)
        pendingSpace = false
    }
    return text
}

private func fails(_ grade: String) -> Bool {
    // Foundation's boundary whitespace includes U+200B. Preserve it in the display text.
    switch grade.uppercased().trimmingCharacters(in: .whitespacesAndNewlines) {
    case "FAIL", "FAILED", "不通過", "未通過": true
    default: false
    }
}

private func numericText(_ element: Element) throws -> String {
    // Normalize whitespace graphemes before Foundation trims boundary scalars
    // such as U+200B. Trimming first can strand a combining mark.
    try label(element).trimmingCharacters(in: .whitespaces)
}

private func credits(from text: String) -> Double? {
    var digits = text[...]
    let wrappers: [Character: Character] = ["[": "]", "<": ">", "(": ")"]
    let marked: Substring?
    if let opener = digits.first, let closer = wrappers[opener] {
        guard digits.last == closer else { return nil }
        marked = digits.dropFirst().dropLast()
    } else if digits.first == "#" {
        marked = digits.dropFirst()
    } else {
        marked = nil
    }
    // Only credit markers allow padding after the transcript text has been normalized.
    if let marked {
        digits = marked.drop(while: \.isWhitespace)
        digits = digits.dropLast(digits.reversed().prefix(while: \.isWhitespace).count)
    }
    let parts = digits.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count <= 2, parts.allSatisfy({ part in
        !part.isEmpty && part.utf8.allSatisfy { (48...57).contains($0) }
    }) else { return nil }
    return Double(digits)
}

private enum CourseColumn: Int {
    case index, term, code, name, credits, grade, remark
}

private func readCourses(_ html: String) throws -> [TranscriptCourse] {
    let document = try SwiftSoup.parse(html)
    let boxes = try document.select("div.box")
    let transcript = try boxes.array().first { box in
        guard let title = try box.select(".box-header h2").first() else { return false }
        return try label(title).contains("歷年學業成績列表")
    }
    guard let table = try transcript?.select("table").first() else { return [] }

    var courses: [TranscriptCourse] = []
    var awaitingColumnLabels = true
    for row in try table.select("tr") {
        // Descendant cells are intentional. NTUST markup can contain nested tables.
        let cells = try row.select("td, th").array()
        guard !cells.isEmpty else { continue }
        // The first row with cells occupies the column-label position.
        // Later rows can supply course fields regardless of their tags or text.
        if awaitingColumnLabels {
            awaitingColumnLabels = false
            continue
        }
        guard cells.count >= 9 else { continue }
        let grade = try label(cells[CourseColumn.grade.rawValue])
        courses.append(try TranscriptCourse(
            // Preserve the full signed 64-bit index across wasm32 and JavaScript.
            index: Int64(numericText(cells[CourseColumn.index.rawValue])).map(String.init),
            term: label(cells[CourseColumn.term.rawValue]),
            code: label(cells[CourseColumn.code.rawValue]),
            name: label(cells[CourseColumn.name.rawValue]),
            credits: credits(from: numericText(cells[CourseColumn.credits.rawValue])),
            grade: grade,
            passed: !fails(grade),
            remark: label(cells[CourseColumn.remark.rawValue])
        ))
    }
    return courses
}

private struct TranscriptSemester: Encodable {
    struct HeadingParts: Encodable {
        let year: String
        let season: String
    }

    let term: String
    let headingParts: HeadingParts?
    let courses: [TranscriptCourse]

    init(term: String, courses: [TranscriptCourse]) {
        self.term = term
        self.courses = courses
        let characters = Array(term)
        headingParts = characters.count == 4
            ? HeadingParts(year: String(characters[0..<3]), season: String(characters[3]))
            : nil
    }
}

private func termPosition(_ term: String) -> (Int64, Int)? {
    let season: Int
    switch term.last {
    case "1": season = 0
    case "2": season = 1
    case "H", "h": season = 2
    default: return nil
    }
    // Use a 64-bit year on wasm32 to match the desktop Swift runtime's range.
    let yearText = term.dropLast().trimmingCharacters(in: .whitespaces)
    return Int64(yearText).map { ($0, season) }
}

private func readSemesters(_ html: String) throws -> [TranscriptSemester] {
    // Swift String keys group canonical Unicode equivalents and retain the first spelling.
    var coursesByTerm: [String: [TranscriptCourse]] = [:]
    for course in try readCourses(html) {
        coursesByTerm[course.term, default: []].append(course)
    }
    return coursesByTerm.keys
        .map { (term: $0, position: termPosition($0)) }
        .sorted { left, right in
            switch (left.position, right.position) {
            case let (left?, right?) where left != right: return left > right
            case (_?, nil): return true
            case (nil, _?): return false
            default: return left.term > right.term
            }
        }
        .map { TranscriptSemester(term: $0.term, courses: coursesByTerm[$0.term, default: []]) }
}

@_cdecl("score_alloc")
func scoreAlloc(_ byteCount: Int) -> UnsafeMutablePointer<UInt8> {
    .allocate(capacity: byteCount)
}

@_cdecl("score_free")
func scoreFree(_ pointer: UnsafeMutablePointer<UInt8>) {
    pointer.deallocate()
}

@_cdecl("score_semesters")
func parseScoreSemesters(
    _ input: UnsafePointer<UInt8>, _ count: Int, _ resultLength: UnsafeMutablePointer<UInt32>
) -> UnsafeMutablePointer<UInt8>? {
    do {
        let html = String(decoding: UnsafeBufferPointer(start: input, count: count), as: UTF8.self)
        let encoder = JSONEncoder()
        encoder.nonConformingFloatEncodingStrategy = .convertToString(
            positiveInfinity: "Infinity", negativeInfinity: "-Infinity", nan: "NaN"
        )
        let result = try encoder.encode(readSemesters(html))
        let output = scoreAlloc(result.count)
        result.copyBytes(to: output, count: result.count)
        resultLength.pointee = UInt32(result.count)
        return output
    } catch {
        return nil
    }
}
