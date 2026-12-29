# Property workflow (Telegram)

All commands require an existing office ID from `/myoffices`.

- `/newproperty OFFICE_ID CODE DEAL_TYPE PROPERTY_TYPE [AREA_SQM] [NEIGHBORHOOD]`
  Creates a draft property. Example: `/newproperty OFFICE_ID TEH-001 sale apartment 85 سعادت‌آباد`.
- `/properties OFFICE_ID`
  Lists up to 20 recently updated properties in that office.
- `/setpropertystatus OFFICE_ID PROPERTY_ID STATUS`
  Changes status. Allowed values: `draft`, `active`, `reserved`, `sold`, `rented`, `archived`.

Deal types: `sale`, `rent`, `mortgage`, `participation`, `pre_sale`.
Property types: `apartment`, `house`, `land`, `commercial`, `office`, `industrial`, `other`.

Only active office members can list properties. Only active `owner`, `admin`, and `agent` members can create or change property status. Every property query is scoped by `office_id`; property codes are unique within an office, not globally. New records start as drafts. Deletion is intentionally not exposed; archive a property instead.

- `/searchproperties OFFICE_ID [status=active;deal=sale;type=apartment;area_min=70;area_max=120;neighborhood=سعادت‌آباد]`
  Searches the office's properties with optional status, deal type, property type, area range, and neighborhood substring filters. Filters are separated with semicolons; neighborhood values may contain spaces.
- `/editproperty OFFICE_ID PROPERTY_ID code=TEH-002;deal=sale;type=apartment;area=95;neighborhood=جنت‌آباد;description=واحد نورگیر`
  Updates only the supplied fields. Use an empty value to clear `area`, `neighborhood`, or `description`, for example `neighborhood=`.
  
Search and update operations require active membership. Only active `owner`, `admin`, and `agent` members can edit properties. Search SQL is always scoped to the supplied `office_id`; all values are bound parameters.
