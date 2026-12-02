-- The "no fact" triggers of 0001 only looked at the agent. Tools write rows
-- with origin 'tool' and actor 'tool:<run>', and the same rule holds for them:
-- only a person asserts or promotes a fact.
DROP TRIGGER attribute_agent_no_fact_ins;
DROP TRIGGER attribute_agent_no_fact_upd;
DROP TRIGGER relation_agent_no_fact_ins;
DROP TRIGGER relation_agent_no_fact_upd;

CREATE TRIGGER attribute_machine_no_fact_ins BEFORE INSERT ON attribute
WHEN new.status = 'fact'
 AND (new.origin IN ('agent','tool') OR new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'machine cannot assert facts'); END;
CREATE TRIGGER attribute_machine_no_fact_upd BEFORE UPDATE OF status ON attribute
WHEN new.status = 'fact' AND old.status <> 'fact'
 AND (new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'machine cannot promote to fact'); END;
CREATE TRIGGER relation_machine_no_fact_ins BEFORE INSERT ON relation
WHEN new.status = 'fact'
 AND (new.origin IN ('agent','tool') OR new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'machine cannot assert facts'); END;
CREATE TRIGGER relation_machine_no_fact_upd BEFORE UPDATE OF status ON relation
WHEN new.status = 'fact' AND old.status <> 'fact'
 AND (new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'machine cannot promote to fact'); END;
