import type { RequestListener } from "node:http";

/** A school calendar whose only event is on another day, so the academic calendar alone decides class days. */
export function withSchoolCalendar(school: RequestListener): RequestListener {
  const calendarPage = "/p/404-1048-78935.php";
  const calendarFile = "/var/file/48/1048/img/calendar.ics";
  return (request, response) => {
    if (request.url === calendarPage) {
      const [year, month] = new Intl.DateTimeFormat("sv-SE", {
        year: "numeric", month: "2-digit", timeZone: "Asia/Taipei",
      }).format().split("-").map(Number);
      const schoolYear = year - (month >= 8 ? 1911 : 1912);
      return response.writeHead(200, { "content-type": "text/html" })
        .end(`<a href="..${calendarFile}">${schoolYear} Calendar</a>`);
    }
    if (request.url === calendarFile) {
      return response.writeHead(200, { "content-type": "text/calendar" })
        .end([
          "BEGIN:VCALENDAR", "VERSION:2.0",
          "BEGIN:VEVENT", "UID:registration", "SUMMARY:Registration",
          "DTSTART;VALUE=DATE:20260216", "DTEND;VALUE=DATE:20260217", "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"));
    }
    return school(request, response);
  };
}
