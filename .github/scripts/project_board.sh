#!/usr/bin/env bash
# Helper for .github/workflows/project-board.yml (#1010).
# Usage:
#   project_board.sh status <item_node_id> <StatusName>
#   project_board.sh fields <item_node_id> <comma,separated,labels>
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?PROJECT_ID is required}"
STATUS_FIELD_ID="${STATUS_FIELD_ID:?STATUS_FIELD_ID is required}"
COMPLEXITY_FIELD_ID="${COMPLEXITY_FIELD_ID:?COMPLEXITY_FIELD_ID is required}"
AREA_FIELD_ID="${AREA_FIELD_ID:?AREA_FIELD_ID is required}"
GH_TOKEN="${GH_TOKEN:?GH_TOKEN is required}"

cmd="${1:?usage: status|fields <item_node_id> ...}"
item_id="${2:?item node id required}"

field_options() {
  local field_id="$1"
  gh api graphql \
    -f query='
      query($project: ID!, $fieldId: ID!) {
        node(id: $project) {
          ... on ProjectV2 {
            field(id: $fieldId) {
              ... on ProjectV2SingleSelectField {
                options { id name }
              }
            }
          }
        }
      }' \
    -f project="$PROJECT_ID" \
    -f fieldId="$field_id" \
    --jq '.data.node.field.options[] | "\(.name)\t\(.id)"'
}

option_id_for() {
  local field_id="$1" label="$2"
  field_options "$field_id" | awk -F'\t' -v n="$label" '$1 == n { print $2; exit }'
}

set_single_select() {
  local field_id="$1" option_id="$2"
  [ -n "$option_id" ] || { echo "No option id for field $field_id"; return 1; }
  gh api graphql \
    -f query='
      mutation($project: ID!, $item: ID!, $field: ID!, $optionId: String!) {
        updateProjectV2ItemFieldValue(input: {
          projectId: $project
          itemId: $item
          fieldId: $field
          value: { singleSelectOptionId: $optionId }
        }) { projectV2Item { id } }
      }' \
    -f project="$PROJECT_ID" \
    -f item="$item_id" \
    -f field="$field_id" \
    -f optionId="$option_id" > /dev/null
}

case "$cmd" in
  status)
    status_name="${3:?status name required}"
    oid=$(option_id_for "$STATUS_FIELD_ID" "$status_name")
    set_single_select "$STATUS_FIELD_ID" "$oid"
    echo "Status → ${status_name}"
    ;;
  fields)
    labels="${3:-}"
    # Complexity from labels (#1010).
    complexity=""
    if echo "$labels" | grep -qi 'complexity:low\|good first issue'; then
      complexity="Low"
    elif echo "$labels" | grep -qi 'complexity:high\|needs-manual-review'; then
      complexity="High"
    elif echo "$labels" | grep -qi 'complexity:medium\|help wanted'; then
      complexity="Medium"
    fi
    # Area from labels (#1010).
    area=""
    if echo "$labels" | grep -qi 'area:docs\|documentation'; then
      area="Docs"
    elif echo "$labels" | grep -qi 'area:ci\|github_actions\|dependencies'; then
      area="CI"
    elif echo "$labels" | grep -qi 'area:contracts\|rust\|bug\|needs-manual-review'; then
      area="Contracts"
    elif echo "$labels" | grep -qi 'area:tooling\|enhancement'; then
      area="Tooling"
    fi
    if [ -n "$complexity" ]; then
      set_single_select "$COMPLEXITY_FIELD_ID" "$(option_id_for "$COMPLEXITY_FIELD_ID" "$complexity")"
      echo "Complexity → ${complexity}"
    fi
    if [ -n "$area" ]; then
      set_single_select "$AREA_FIELD_ID" "$(option_id_for "$AREA_FIELD_ID" "$area")"
      echo "Area → ${area}"
    fi
    ;;
  *)
    echo "Unknown command: $cmd" >&2
    exit 1
    ;;
esac
