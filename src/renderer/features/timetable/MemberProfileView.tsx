import { Fragment, useState } from "react";
import type { CourseMember, MemberProfile } from "../../../shared/course-members";
import { useLocalization } from "../../localization";

// The two digits following the admission year identify the NTUST program.
const departments = {
  "01": "course_member_department_im",
  "02": "course_member_department_et",
  "03": "course_member_department_me",
  "04": "course_member_department_tx",
  "05": "course_member_department_ct",
  "06": "course_member_department_ch",
  "07": "course_member_department_ee",
  "08": "course_member_department_ba",
  "09": "course_member_department_mi",
  "10": "course_member_department_dt",
  "11": "course_member_department_ve",
  "12": "course_member_department_ac",
  "13": "course_member_department_ad",
  "15": "course_member_department_cs",
  "16": "course_member_department_mg",
  "17": "course_member_department_fl",
  "18": "course_member_department_fn",
  "19": "course_member_department_eo",
  "20": "course_member_department_tm",
  "21": "course_member_department_ma",
  "22": "course_member_department_en",
  "23": "course_member_department_be",
  "24": "course_member_department_pa",
  "25": "course_member_department_ci",
  "27": "course_member_department_ic",
  "30": "course_member_department_hc",
  "31": "course_member_department_ce",
  "32": "course_member_department_ec",
  "33": "course_member_department_mb",
  "37": "course_member_department_gd",
  "51": "course_member_department_si",
  "52": "course_member_department_ai",
  "53": "course_member_department_es",
  "54": "course_member_department_as",
} as const;

/** `member` is the list's copy, which is where Mac takes every row from. */
export function MemberProfileView({ member, profile, openPicture }: {
  member: CourseMember; profile?: MemberProfile; openPicture: () => Promise<void>;
}) {
  const { messages } = useLocalization();
  const [failed, setFailed] = useState(false);
  const code = /^[BMD]\d{3}(\d{2})\d{3}$/iu.exec(member.studentId)?.[1];
  const department = code && departments[code as keyof typeof departments];
  // A list saved before it held these two leaves them to the saved profile.
  const email = member.email ?? profile?.email;
  const groups = member.groups ?? profile?.groups ?? [];
  return <article>
    {profile?.picture && <button type="button" onClick={() => {
      setFailed(false);
      void openPicture().catch(() => setFailed(true));
    }}><img width="100" height="100" alt={member.name} src={profile.picture} /></button>}
    {failed && <span role="alert">{messages.course_member_picture_unreadable}</span>}
    <dl>
      {member.studentId && <><dt>{messages.sign_in_student_id}</dt><dd>{member.studentId}</dd></>}
      {department && <><dt>{messages.course_member_department}</dt><dd>{messages[department]}</dd></>}
      {email && <><dt>{messages.course_member_email}</dt><dd><a
        // Encoded, so that what Moodle holds cannot add a subject or a body to the letter.
        href={`mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`} onClick={event => {
          event.preventDefault();
          void window.tigerDuck.openBulletinLink(event.currentTarget.href).catch(() => {});
        }}>{email}</a></dd></>}
      {groups.length > 0 && <><dt>{messages.course_member_groups}</dt><dd>{groups.join("、")}</dd></>}
      {member.fields?.map((field, i) => <Fragment key={i}><dt>{field.name}</dt><dd>{field.value}</dd></Fragment>)}
    </dl>
    {member.description && <p>{member.description}</p>}
    {!!member.interests?.length && <p className="member-interests">
      {member.interests.map((interest, i) => <span key={i}>#{interest}</span>)}
    </p>}
    {!!profile?.courses.length && <section><h3>{messages.course_member_common_courses}</h3>
      <ul>{profile.courses.map((name, i) => <li key={i}>{name}</li>)}</ul>
    </section>}
  </article>;
}
