import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
// Mac's loginErrorClassNames, in the order Mac looks for a sign-in error message.
const loginErrorClassOrder = ["field-validation-error", "validation-summary-errors", "alert-danger", "text-danger"];
const loginErrorClasses = new Set(loginErrorClassOrder);

interface SchoolForm {
  id: string | undefined;
  action: string | undefined;
  fields: URLSearchParams;
}

export function* elements(root: Node) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if ("tagName" in node) yield node;
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
        pending.push(node.childNodes[index]);
      }
    }
  }
}

export function textContent(node: Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textContent).join("") : "";
}

export function attr(element: Element, name: string) {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

export function readSchoolPage(html: string | DefaultTreeAdapterTypes.Document) {
  const forms: SchoolForm[] = [];
  let hasLoginError = false;
  for (const element of elements(typeof html === "string" ? parse(html) : html)) {
    if (!hasLoginError && attr(element, "class")?.split(/\s+/).some((name) => loginErrorClasses.has(name))) {
      hasLoginError = element.childNodes.some((child) => "tagName" in child || ("value" in child && child.value.trim()));
    }
    if (element.tagName !== "form") continue;
    const fields = new URLSearchParams();
    for (const input of elements(element)) {
      if (input.tagName !== "input" || attr(input, "disabled") !== undefined) continue;
      const name = attr(input, "name");
      if (name) fields.append(name, attr(input, "value") ?? "");
    }
    forms.push({ id: attr(element, "id"), action: attr(element, "action"), fields });
  }
  return { forms, hasLoginError };
}

/** Like Mac's `HTMLParser.loginErrorMessage`: the first nonblank error text, by class priority. */
export function loginErrorMessage(html: string) {
  const document = parse(html);
  for (const name of loginErrorClassOrder) {
    for (const element of elements(document)) {
      if (!attr(element, "class")?.split(/\s+/).includes(name)) continue;
      const text = textContent(element).replace(/\s+/g, " ").trim();
      if (text) return text;
    }
  }
}

export function hasCredentialFields({ fields }: SchoolForm) {
  return fields.has("Username") && fields.has("Password");
}

export function findLoginForm(forms: SchoolForm[]) {
  return forms.find((form) => form.id === "loginForm") ?? forms.find(hasCredentialFields);
}

export function isOidcBridge({ fields }: SchoolForm) {
  return fields.has("code") && fields.has("state") && fields.has("iss");
}

export function isServiceBridge(form: SchoolForm) {
  const { action, fields } = form;
  return action && !action.toLowerCase().includes("logout") &&
    !fields.has("Username") && !fields.has("Password") &&
    (isOidcBridge(form) || ["id_token", "SAMLResponse", "RelayState", "wresult", "wctx"]
      .some((name) => fields.has(name)));
}
