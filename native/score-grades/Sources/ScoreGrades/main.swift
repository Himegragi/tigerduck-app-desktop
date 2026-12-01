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

private func credits(from label: String) -> Double? {
    var digits = label[...]
    let wrappers: [Character: Character] = ["[": "]", "<": ">", "(": ")"]
    if let opener = digits.first {
        if let closer = wrappers[opener] {
            guard digits.count >= 2, digits.last == closer else { return nil }
            digits = digits.dropFirst().dropLast()
        } else if opener == "#" {
            digits = digits.dropFirst()
        }
    }
    let value = digits.trimmingCharacters(in: CharacterSet(charactersIn: " "))
    let parts = value.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count <= 2, parts.allSatisfy({ part in
        !part.isEmpty && part.utf8.allSatisfy { (48...57).contains($0) }
    }), let number = Double(value), number.isFinite else { return nil }
    return number
}

private func isColumnHeader(_ row: Element) throws -> Bool {
    // A nested table may supply course fields, but its headers describe only its own rows.
    let ownCells = row.children().array().filter { ["td", "th"].contains($0.tagName()) }
    guard ownCells.count >= 3 else { return false }
    if try ownCells.allSatisfy({ try $0.tagName() == "th" && $0.attr("scope").lowercased() != "row" }) {
        return true
    }
    let term = try label(ownCells[1]).lowercased()
    let code = try label(ownCells[2]).lowercased()
    switch (term, code) {
    case ("學期", "課號"), ("学期", "课号"): return true
    default:
        return ["term", "semester"].contains(term) &&
            ["course code", "course no", "course no.", "course number"].contains(code)
    }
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
    for row in try table.select("tr") {
        // Descendant cells are intentional. NTUST markup can contain nested tables.
        let cells = try row.select("td, th").array()
        guard cells.count >= 9, try !isColumnHeader(row) else { continue }
        let grade = try label(cells[5])
        courses.append(try TranscriptCourse(
            // Preserve the full signed 64-bit index across wasm32 and JavaScript.
            index: Int64(label(cells[0])).map(String.init),
            term: label(cells[1]),
            code: label(cells[2]),
            name: label(cells[3]),
            credits: credits(from: label(cells[4])),
            grade: grade,
            passed: !fails(grade),
            remark: label(cells[6])
        ))
    }
    return courses
}

@_cdecl("score_alloc")
func scoreAlloc(_ byteCount: Int) -> UnsafeMutablePointer<UInt8> {
    .allocate(capacity: byteCount)
}

@_cdecl("score_free")
func scoreFree(_ pointer: UnsafeMutablePointer<UInt8>) {
    pointer.deallocate()
}

@_cdecl("score_rows")
func parseScoreRows(
    _ input: UnsafePointer<UInt8>, _ count: Int, _ resultLength: UnsafeMutablePointer<UInt32>
) -> UnsafeMutablePointer<UInt8>? {
    do {
        let html = String(decoding: UnsafeBufferPointer(start: input, count: count), as: UTF8.self)
        let result = try JSONEncoder().encode(readCourses(html))
        let output = scoreAlloc(result.count)
        result.copyBytes(to: output, count: result.count)
        resultLength.pointee = UInt32(result.count)
        return output
    } catch {
        return nil
    }
}
