import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { FsListing, Project } from "../lib/types";
import { useAtlasStore } from "../store/useAtlasStore";
import { ProjectPicker } from "./ProjectPicker";

const listing: FsListing = {
  path: "D:\\projects",
  parent: "D:\\",
  roots: ["C:\\", "D:\\"],
  entries: [
    {
      name: "taskflow",
      path: "D:\\projects\\taskflow",
      type: "directory",
      is_project_hint: true,
    },
    {
      name: "notes",
      path: "D:\\projects\\notes",
      type: "directory",
      is_project_hint: false,
    },
  ],
};

const project: Project = {
  id: "p1",
  name: "taskflow",
  root_path: "D:\\projects\\taskflow",
  status: "ready",
  created_at: null,
  updated_at: null,
  last_analyzed_at: null,
  error: null,
  stats: {},
  capabilities: {},
  watcher_enabled: false,
  analysis_version: 8,
};

beforeEach(() => {
  useAtlasStore.setState({
    pickerOpen: true,
    fsListing: listing,
    fsLoading: false,
    fsError: null,
    creatingProject: false,
    projects: [project],
    selectedProjectId: "p1",
  });
});

describe("ProjectPicker", () => {
  it("lists folders, project hints and existing projects", () => {
    render(<ProjectPicker />);

    expect(screen.getByText("Choose a project")).toBeInTheDocument();
    expect(screen.getByText("Existing")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /taskflow/i }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("notes")).toBeInTheDocument();
    expect(screen.getByText("project")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /analyze this folder/i })).toBeInTheDocument();
  });
});
