import axios from "axios";

export function loadUser(id) {
  return axios.get(`/api/users/${id}`);
}

export function createUser(body) {
  return fetch("/api/users", { method: "POST", body: JSON.stringify(body) });
}
